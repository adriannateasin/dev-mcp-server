import { env } from "../config/env.js";
import { createJsonClient, getBasicOrBearerHeaders, trimTrailingSlash } from "./http.js";

const projectMetadataCache = new Map();
const issueLinkTypesCache = { value: null };

function ensureConfigured() {
  if (!env.JIRA_BASE_URL) {
    throw new Error("JIRA_BASE_URL is required.");
  }
}

function createClient() {
  ensureConfigured();
  return createJsonClient({
    baseURL: trimTrailingSlash(env.JIRA_BASE_URL),
    headers: {
      ...getBasicOrBearerHeaders({
        bearerToken: env.JIRA_BEARER_TOKEN,
        username: env.JIRA_EMAIL,
        password: env.JIRA_API_TOKEN,
        serviceName: "JIRA"
      })
    }
  });
}

function jiraBaseUrl() {
  return trimTrailingSlash(env.JIRA_BASE_URL);
}

function normalizeLookupValue(value) {
  return String(value ?? "").trim().toLowerCase();
}

async function getProjectMetadata(projectKey) {
  const normalizedProjectKey = String(projectKey ?? "").trim().toUpperCase();
  if (!normalizedProjectKey) {
    throw new Error("project_key is required.");
  }

  if (projectMetadataCache.has(normalizedProjectKey)) {
    return projectMetadataCache.get(normalizedProjectKey);
  }

  const client = createClient();
  const response = await client.get(`/rest/api/3/project/${encodeURIComponent(normalizedProjectKey)}`, {
    params: {
      expand: "issueTypes"
    }
  });

  projectMetadataCache.set(normalizedProjectKey, response.data);
  return response.data;
}

async function resolveIssueType(projectKey, issueType = "Task") {
  const requested = String(issueType ?? "Task").trim();
  if (!requested) {
    throw new Error("issue_type must be a non-empty string when provided.");
  }

  const projectMetadata = await getProjectMetadata(projectKey);
  const issueTypes = projectMetadata.issueTypes ?? [];
  const normalizedRequested = normalizeLookupValue(requested);
  const matchedIssueType = issueTypes.find(
    (candidate) =>
      normalizeLookupValue(candidate.id) === normalizedRequested || normalizeLookupValue(candidate.name) === normalizedRequested
  );

  if (!matchedIssueType) {
    const availableTypes = issueTypes.map((candidate) => candidate.name).filter(Boolean).join(", ");
    throw new Error(
      `Unsupported issue_type \"${requested}\" for project ${String(projectKey).trim().toUpperCase()}. Available types: ${availableTypes}`
    );
  }

  return matchedIssueType;
}

async function resolveAssigneeAccountId(projectKey, assignee) {
  if (assignee === undefined || assignee === null || String(assignee).trim() === "") {
    return null;
  }

  const requested = String(assignee).trim();
  const normalizedRequested = normalizeLookupValue(requested);
  const client = createClient();
  const response = await client.get("/rest/api/3/user/assignable/search", {
    params: {
      project: String(projectKey).trim().toUpperCase(),
      query: requested
    }
  });

  const matches = response.data ?? [];
  if (matches.length === 0) {
    throw new Error(`No assignable Jira user found for \"${requested}\" in project ${String(projectKey).trim().toUpperCase()}.`);
  }

  const exactMatches = matches.filter(
    (candidate) =>
      normalizeLookupValue(candidate.accountId) === normalizedRequested ||
      normalizeLookupValue(candidate.displayName) === normalizedRequested ||
      normalizeLookupValue(candidate.emailAddress) === normalizedRequested
  );

  if (exactMatches.length === 1) {
    return exactMatches[0].accountId;
  }

  if (exactMatches.length > 1) {
    const candidateNames = exactMatches.map((candidate) => candidate.displayName ?? candidate.accountId).join(", ");
    throw new Error(`Assignee \"${requested}\" is ambiguous. Matches: ${candidateNames}`);
  }

  if (matches.length === 1) {
    return matches[0].accountId;
  }

  const candidateNames = matches.slice(0, 5).map((candidate) => candidate.displayName ?? candidate.accountId).join(", ");
  throw new Error(`Assignee \"${requested}\" is ambiguous. Matches: ${candidateNames}`);
}

async function getIssueLinkTypes() {
  if (issueLinkTypesCache.value) {
    return issueLinkTypesCache.value;
  }

  const client = createClient();
  const response = await client.get("/rest/api/3/issueLinkType");
  issueLinkTypesCache.value = response.data?.issueLinkTypes ?? [];
  return issueLinkTypesCache.value;
}

async function resolveIssueLinkType(linkType = "Relates") {
  const requested = String(linkType ?? "Relates").trim();
  if (!requested) {
    throw new Error("link_type must be a non-empty string when provided.");
  }

  const linkTypes = await getIssueLinkTypes();
  const normalizedRequested = normalizeLookupValue(requested);
  const matchedLinkType = linkTypes.find(
    (candidate) =>
      normalizeLookupValue(candidate.id) === normalizedRequested ||
      normalizeLookupValue(candidate.name) === normalizedRequested ||
      normalizeLookupValue(candidate.inward) === normalizedRequested ||
      normalizeLookupValue(candidate.outward) === normalizedRequested
  );

  if (!matchedLinkType) {
    const availableTypes = linkTypes.map((candidate) => candidate.name).filter(Boolean).join(", ");
    throw new Error(`Unsupported link_type \"${requested}\". Available types: ${availableTypes}`);
  }

  return matchedLinkType;
}

async function createIssueLink({ issueKey, linkedIssueKey, linkType = "Relates", linkDirection = "outward" }) {
  const normalizedIssueKey = String(issueKey ?? "").trim().toUpperCase();
  const normalizedLinkedIssueKey = String(linkedIssueKey ?? "").trim().toUpperCase();
  if (!normalizedIssueKey || !normalizedLinkedIssueKey) {
    throw new Error("issueKey and linkedIssueKey are required for issue linking.");
  }

  const normalizedDirection = normalizeLookupValue(linkDirection || "outward");
  if (!["outward", "inward"].includes(normalizedDirection)) {
    throw new Error('link_direction must be either "outward" or "inward" when provided.');
  }

  const resolvedLinkType = await resolveIssueLinkType(linkType);
  const payload = {
    type: { name: resolvedLinkType.name }
  };

  if (normalizedDirection === "outward") {
    payload.outwardIssue = { key: normalizedIssueKey };
    payload.inwardIssue = { key: normalizedLinkedIssueKey };
  } else {
    payload.outwardIssue = { key: normalizedLinkedIssueKey };
    payload.inwardIssue = { key: normalizedIssueKey };
  }

  const client = createClient();
  await client.post("/rest/api/3/issueLink", payload);

  return {
    type: resolvedLinkType.name,
    direction: normalizedDirection,
    linkedIssueKey: normalizedLinkedIssueKey
  };
}

function createAdfTextDocument(text) {
  const normalized = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    throw new Error("Text content must be a non-empty string.");
  }

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => ({
      type: "paragraph",
      content: [{ type: "text", text: paragraph }]
    }));

  return {
    type: "doc",
    version: 1,
    content: paragraphs.length > 0 ? paragraphs : [{ type: "paragraph", content: [] }]
  };
}

export async function getIssue(issueKey) {
  if (!issueKey) {
    throw new Error("issue_key is required.");
  }
  const client = createClient();
  const response = await client.get(`/rest/api/3/issue/${encodeURIComponent(issueKey)}`);
  const issue = response.data;
  return {
    key: issue.key,
    summary: issue.fields?.summary,
    status: issue.fields?.status?.name,
    issueType: issue.fields?.issuetype?.name,
    priority: issue.fields?.priority?.name,
    assignee: issue.fields?.assignee?.displayName ?? null,
    reporter: issue.fields?.reporter?.displayName ?? null,
    updated: issue.fields?.updated,
    url: `${jiraBaseUrl()}/browse/${issue.key}`,
    raw: issue
  };
}

export async function searchIssues(jql, maxResults = env.JIRA_DEFAULT_MAX_RESULTS) {
  if (!jql) {
    throw new Error("jql is required.");
  }
  const client = createClient();
  const response = await client.post("/rest/api/3/search/jql", {
    jql,
    maxResults,
    fields: ["summary", "status", "issuetype", "updated"]
  });
  const data = response.data;
  const issues = data.issues ?? [];
  return {
    total: data.total ?? issues.length,
    startAt: data.startAt ?? null,
    maxResults: data.maxResults ?? maxResults,
    nextPageToken: data.nextPageToken ?? null,
    isLast: data.isLast ?? null,
    issues: issues.map((issue) => ({
      key: issue.key,
      summary: issue.fields?.summary,
      status: issue.fields?.status?.name,
      issueType: issue.fields?.issuetype?.name,
      updated: issue.fields?.updated,
      url: `${jiraBaseUrl()}/browse/${issue.key}`
    }))
  };
}

export async function addIssueComment(issueKey, comment) {
  if (!issueKey) {
    throw new Error("issue_key is required.");
  }
  if (!comment || !String(comment).trim()) {
    throw new Error("comment is required.");
  }

  const client = createClient();
  const response = await client.post(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, {
    body: createAdfTextDocument(comment)
  });
  const createdComment = response.data;

  return {
    issueKey,
    commentId: createdComment.id,
    created: createdComment.created ?? null,
    updated: createdComment.updated ?? null,
    url: `${jiraBaseUrl()}/browse/${issueKey}`
  };
}

export async function createIssue({
  projectKey,
  summary,
  description,
  issueType = "Task",
  assignee,
  labels = [],
  parentIssueKey,
  linkedIssueKey,
  linkType = "Relates",
  linkDirection = "outward"
}) {
  const normalizedProjectKey = String(projectKey ?? "").trim().toUpperCase();
  if (!normalizedProjectKey) {
    throw new Error("project_key is required.");
  }

  const normalizedSummary = String(summary ?? "").trim();
  if (!normalizedSummary) {
    throw new Error("summary is required.");
  }

  if (!Array.isArray(labels)) {
    throw new Error("labels must be an array when provided.");
  }

  const resolvedIssueType = await resolveIssueType(normalizedProjectKey, issueType);
  const normalizedParentIssueKey = String(parentIssueKey ?? "").trim().toUpperCase();
  if (resolvedIssueType.subtask && !normalizedParentIssueKey) {
    throw new Error(`parent_issue_key is required when creating a ${resolvedIssueType.name}.`);
  }

  const assigneeAccountId = await resolveAssigneeAccountId(normalizedProjectKey, assignee);
  const normalizedLabels = labels
    .map((label) => String(label ?? "").trim())
    .filter(Boolean);

  const fields = {
    project: { key: normalizedProjectKey },
    summary: normalizedSummary,
    issuetype: { id: resolvedIssueType.id }
  };

  if (description !== undefined) {
    fields.description = createAdfTextDocument(description);
  }
  if (assigneeAccountId) {
    fields.assignee = { accountId: assigneeAccountId };
  }
  if (normalizedLabels.length > 0) {
    fields.labels = normalizedLabels;
  }
  if (normalizedParentIssueKey) {
    fields.parent = { key: normalizedParentIssueKey };
  }

  const client = createClient();
  const response = await client.post("/rest/api/3/issue", { fields });
  const createdIssue = response.data;
  const normalizedLinkedIssueKey = String(linkedIssueKey ?? "").trim().toUpperCase();

  let linkResult = null;
  let linkWarning = null;
  if (normalizedLinkedIssueKey) {
    try {
      linkResult = await createIssueLink({
        issueKey: createdIssue.key,
        linkedIssueKey: normalizedLinkedIssueKey,
        linkType,
        linkDirection
      });
    } catch (error) {
      linkWarning = `Issue ${createdIssue.key} was created, but linking to ${normalizedLinkedIssueKey} failed: ${error.message}`;
    }
  }

  return {
    id: createdIssue.id,
    key: createdIssue.key,
    projectKey: normalizedProjectKey,
    summary: normalizedSummary,
    issueType: resolvedIssueType.name,
    assignee: assigneeAccountId ? assignee ?? assigneeAccountId : null,
    labels: normalizedLabels,
    parentIssueKey: normalizedParentIssueKey || null,
    link: linkResult,
    warning: linkWarning,
    url: `${jiraBaseUrl()}/browse/${createdIssue.key}`
  };
}

export async function updateIssue(issueKey, { summary, description }) {
  if (!issueKey) {
    throw new Error("issue_key is required.");
  }

  const fields = {};
  if (summary !== undefined) {
    if (!String(summary).trim()) {
      throw new Error("summary must be a non-empty string when provided.");
    }
    fields.summary = String(summary).trim();
  }
  if (description !== undefined) {
    fields.description = createAdfTextDocument(description);
  }

  if (Object.keys(fields).length === 0) {
    throw new Error("Provide at least one editable field: summary or description.");
  }

  const client = createClient();
  await client.put(`/rest/api/3/issue/${encodeURIComponent(issueKey)}`, { fields });

  return {
    issueKey,
    updatedFields: Object.keys(fields),
    url: `${jiraBaseUrl()}/browse/${issueKey}`
  };
}

export async function healthCheck() {
  const client = createClient();
  const started = Date.now();
  await client.get("/rest/api/3/myself");
  return {
    status: "ok",
    latencyMs: Date.now() - started
  };
}
