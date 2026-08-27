import { env } from "../config/env.js";
import { adfToText, toAdf } from "./adf.js";
import { createJsonClient, getBasicOrBearerHeaders, trimTrailingSlash } from "./http.js";

const projectMetadataCache = new Map();
const issueLinkTypesCache = { value: null };
const fieldCatalogCache = { fields: null, byId: null, byName: null };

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

function looksLikeAccountId(value) {
  const candidate = String(value ?? "");
  return /^[0-9a-f]{24}$/i.test(candidate) || /^[0-9a-z]+:[0-9a-f-]{36}$/i.test(candidate);
}

async function resolveUserAccountId(value) {
  const requested = String(value ?? "").trim();
  if (!requested) {
    throw new Error("User field values must be a non-empty accountId, email, or display name.");
  }
  if (looksLikeAccountId(requested)) {
    return requested;
  }

  const client = createClient();
  const response = await client.get("/rest/api/3/user/search", { params: { query: requested } });
  const matches = response.data ?? [];
  if (matches.length === 0) {
    throw new Error(`No Jira user found for "${requested}".`);
  }

  const normalizedRequested = normalizeLookupValue(requested);
  const exactMatches = matches.filter(
    (candidate) =>
      normalizeLookupValue(candidate.displayName) === normalizedRequested ||
      normalizeLookupValue(candidate.emailAddress) === normalizedRequested
  );

  if (exactMatches.length === 1) {
    return exactMatches[0].accountId;
  }
  if (matches.length === 1) {
    return matches[0].accountId;
  }

  const candidateNames = (exactMatches.length > 1 ? exactMatches : matches)
    .slice(0, 5)
    .map((candidate) => `${candidate.displayName ?? "?"} (${candidate.accountId})`)
    .join(", ");
  throw new Error(`User "${requested}" is ambiguous. Matches: ${candidateNames}`);
}

async function getFieldCatalog(refresh = false) {
  if (!refresh && fieldCatalogCache.fields) {
    return fieldCatalogCache;
  }

  const client = createClient();
  const response = await client.get("/rest/api/3/field");
  const fields = Array.isArray(response.data) ? response.data : [];
  const byId = new Map();
  const byName = new Map();

  for (const field of fields) {
    for (const identifier of [field.id, field.key]) {
      const normalized = normalizeLookupValue(identifier);
      if (normalized && !byId.has(normalized)) {
        byId.set(normalized, field);
      }
    }

    const normalizedName = normalizeLookupValue(field.name);
    if (normalizedName) {
      // Field names are not unique across contexts, so keep every candidate and report ambiguity.
      byName.set(normalizedName, [...(byName.get(normalizedName) ?? []), field]);
    }
  }

  fieldCatalogCache.fields = fields;
  fieldCatalogCache.byId = byId;
  fieldCatalogCache.byName = byName;
  return fieldCatalogCache;
}

function suggestFieldNames(catalog, requested) {
  const normalized = normalizeLookupValue(requested);
  const suggestions = catalog.fields
    .filter((field) => {
      const name = normalizeLookupValue(field.name);
      return name.includes(normalized) || normalized.includes(name);
    })
    .slice(0, 5)
    .map((field) => `${field.name} (${field.id})`);

  return suggestions.length > 0 ? ` Did you mean: ${suggestions.join(", ")}?` : "";
}

async function resolveField(nameOrId) {
  const requested = String(nameOrId ?? "").trim();
  if (!requested) {
    throw new Error("Keys in `fields` must be non-empty Jira field ids or names.");
  }

  const catalog = await getFieldCatalog();
  const matchedById = catalog.byId.get(normalizeLookupValue(requested));
  if (matchedById) {
    return matchedById;
  }

  const matchedByName = catalog.byName.get(normalizeLookupValue(requested)) ?? [];
  if (matchedByName.length === 1) {
    return matchedByName[0];
  }
  if (matchedByName.length > 1) {
    const ids = matchedByName.map((field) => field.id).join(", ");
    throw new Error(`Field name "${requested}" is ambiguous. Use one of these ids instead: ${ids}`);
  }

  throw new Error(
    `Unknown Jira field "${requested}".${suggestFieldNames(catalog, requested)} Call list_fields to see available ids and names.`
  );
}

// Field types where Jira expects {name: value} rather than a bare string.
const NAME_KEYED_TYPES = new Set(["priority", "resolution", "issuetype", "component", "version", "group", "status", "securitylevel"]);

async function coerceScalarValue(field, value, schemaType) {
  const custom = field.schema?.custom ?? "";

  if (custom.endsWith("gh-sprint")) {
    // The Sprint field reads back as an array of objects but only accepts a bare sprint id on write.
    const sprintId = Number(value);
    if (!Number.isFinite(sprintId)) {
      throw new Error(`Sprint field "${field.name}" expects a numeric sprint id, received "${value}".`);
    }
    return sprintId;
  }

  if (schemaType === "number") {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      throw new Error(`Field "${field.name}" expects a number, received "${value}".`);
    }
    return parsed;
  }
  if (schemaType === "user") {
    return { accountId: await resolveUserAccountId(value) };
  }
  if (schemaType === "option") {
    return { value: String(value) };
  }
  if (schemaType === "project") {
    return { key: String(value).trim().toUpperCase() };
  }
  if (schemaType === "issuelink") {
    return { key: String(value).trim().toUpperCase() };
  }
  if (NAME_KEYED_TYPES.has(schemaType)) {
    return { name: String(value) };
  }

  return value;
}

/**
 * Turns a caller-supplied value into the shape the Jira REST API expects.
 * Objects and arrays of objects are passed through untouched so a caller who already knows the
 * exact Jira shape is never second-guessed; bare strings and numbers are wrapped according to the
 * field's declared schema type.
 */
async function coerceFieldValue(field, value) {
  if (value === null) {
    return null;
  }

  const schemaType = field.schema?.type;

  // Sprint reads back as an array but is written as a bare id, so it must bypass the array branch.
  if (field.schema?.custom?.endsWith("gh-sprint") && typeof value !== "object") {
    return await coerceScalarValue(field, value, schemaType);
  }

  if (schemaType === "array") {
    const items = Array.isArray(value) ? value : [value];
    const itemType = field.schema?.items;
    return await Promise.all(
      items.map(async (item) =>
        item !== null && typeof item === "object" ? item : await coerceScalarValue(field, item, itemType)
      )
    );
  }

  if (typeof value === "object") {
    return value;
  }

  return await coerceScalarValue(field, value, schemaType);
}

async function buildFieldsPassthrough(fields) {
  if (fields === undefined || fields === null) {
    return { payload: {}, applied: [] };
  }
  if (typeof fields !== "object" || Array.isArray(fields)) {
    throw new Error("fields must be an object mapping Jira field ids or names to values.");
  }

  const payload = {};
  const applied = [];

  for (const [key, rawValue] of Object.entries(fields)) {
    const field = await resolveField(key);
    payload[field.id] = await coerceFieldValue(field, rawValue);
    applied.push({ requested: key, fieldId: field.id, name: field.name });
  }

  return { payload, applied };
}

export async function listFields({ query, type = "all", maxResults = 100, refresh = false } = {}) {
  const catalog = await getFieldCatalog(refresh);
  const normalizedType = normalizeLookupValue(type) || "all";
  if (!["all", "custom", "system"].includes(normalizedType)) {
    throw new Error('type must be one of "all", "custom", or "system".');
  }

  const normalizedQuery = normalizeLookupValue(query);
  const filtered = catalog.fields.filter((field) => {
    if (normalizedType === "custom" && !field.custom) {
      return false;
    }
    if (normalizedType === "system" && field.custom) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    return (
      normalizeLookupValue(field.name).includes(normalizedQuery) ||
      normalizeLookupValue(field.id).includes(normalizedQuery)
    );
  });

  const limit = Number.isFinite(Number(maxResults)) && Number(maxResults) > 0 ? Number(maxResults) : 100;

  return {
    total: filtered.length,
    returned: Math.min(filtered.length, limit),
    truncated: filtered.length > limit,
    fields: filtered.slice(0, limit).map((field) => ({
      id: field.id,
      name: field.name,
      custom: Boolean(field.custom),
      type: field.schema?.type ?? null,
      items: field.schema?.items ?? null,
      customType: field.schema?.custom ?? null
    }))
  };
}

function compactAllowedValues(allowedValues, maxAllowedValues) {
  if (!Array.isArray(allowedValues) || allowedValues.length === 0) {
    return { allowedValues: null, allowedValuesTotal: 0 };
  }

  const compacted = allowedValues.slice(0, maxAllowedValues).map((option) => {
    const label = option.name ?? option.value ?? option.key ?? null;
    return option.id ? { id: option.id, label } : { label };
  });

  return { allowedValues: compacted, allowedValuesTotal: allowedValues.length };
}

export async function getCreateMeta({ projectKey, issueType, onlyRequired = false, maxAllowedValues = 20 }) {
  const normalizedProjectKey = String(projectKey ?? "").trim().toUpperCase();
  if (!normalizedProjectKey) {
    throw new Error("project_key is required.");
  }

  const client = createClient();

  if (issueType === undefined || issueType === null || String(issueType).trim() === "") {
    const response = await client.get(
      `/rest/api/3/issue/createmeta/${encodeURIComponent(normalizedProjectKey)}/issuetypes`,
      { params: { maxResults: 100 } }
    );
    const issueTypes = response.data?.values ?? [];
    return {
      projectKey: normalizedProjectKey,
      issueTypes: issueTypes.map((candidate) => ({
        id: candidate.id,
        name: candidate.name,
        subtask: Boolean(candidate.subtask),
        description: candidate.description || null
      })),
      hint: "Call get_create_meta again with issue_type to see the fields that type accepts."
    };
  }

  const resolvedIssueType = await resolveIssueType(normalizedProjectKey, issueType);
  const collected = [];
  let startAt = 0;

  // The createmeta field endpoint pages at 50; a configured project can exceed that.
  for (let page = 0; page < 10; page += 1) {
    const response = await client.get(
      `/rest/api/3/issue/createmeta/${encodeURIComponent(normalizedProjectKey)}/issuetypes/${encodeURIComponent(resolvedIssueType.id)}`,
      { params: { startAt, maxResults: 50 } }
    );
    const values = response.data?.values ?? [];
    collected.push(...values);

    const total = response.data?.total;
    startAt += values.length;
    if (values.length === 0 || (Number.isFinite(total) && startAt >= total)) {
      break;
    }
  }

  const normalizedMaxAllowedValues =
    Number.isFinite(Number(maxAllowedValues)) && Number(maxAllowedValues) >= 0 ? Number(maxAllowedValues) : 20;

  const mapped = collected.map((field) => {
    const { allowedValues, allowedValuesTotal } = compactAllowedValues(field.allowedValues, normalizedMaxAllowedValues);
    return {
      fieldId: field.fieldId ?? field.key,
      name: field.name,
      required: Boolean(field.required),
      type: field.schema?.type ?? null,
      items: field.schema?.items ?? null,
      customType: field.schema?.custom ?? null,
      hasDefaultValue: Boolean(field.hasDefaultValue),
      operations: field.operations ?? [],
      ...(allowedValues ? { allowedValues, allowedValuesTotal } : {})
    };
  });

  const visible = onlyRequired ? mapped.filter((field) => field.required) : mapped;

  return {
    projectKey: normalizedProjectKey,
    issueType: { id: resolvedIssueType.id, name: resolvedIssueType.name, subtask: Boolean(resolvedIssueType.subtask) },
    requiredFieldIds: mapped.filter((field) => field.required).map((field) => field.fieldId),
    totalFields: mapped.length,
    fields: visible
  };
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

export const DEFAULT_RICH_TEXT_FORMAT = "markdown";

export async function getIssue(issueKey) {
  if (!issueKey) {
    throw new Error("issue_key is required.");
  }
  const client = createClient();
  const response = await client.get(`/rest/api/3/issue/${encodeURIComponent(issueKey)}`);
  const issue = response.data;
  const description = issue.fields?.description;

  return {
    key: issue.key,
    summary: issue.fields?.summary,
    status: issue.fields?.status?.name,
    issueType: issue.fields?.issuetype?.name,
    priority: issue.fields?.priority?.name,
    assignee: issue.fields?.assignee?.displayName ?? null,
    reporter: issue.fields?.reporter?.displayName ?? null,
    updated: issue.fields?.updated,
    // Descriptions are ADF documents; render them so callers do not have to walk the tree.
    description: description ? adfToText(description).trim() : null,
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

export async function addIssueComment(issueKey, comment, commentFormat = DEFAULT_RICH_TEXT_FORMAT) {
  if (!issueKey) {
    throw new Error("issue_key is required.");
  }
  if (comment === undefined || comment === null || (typeof comment === "string" && !comment.trim())) {
    throw new Error("comment is required.");
  }

  const client = createClient();
  const response = await client.post(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, {
    body: toAdf(comment, commentFormat)
  });
  const createdComment = response.data;

  return {
    issueKey,
    commentId: createdComment.id,
    commentFormat,
    created: createdComment.created ?? null,
    updated: createdComment.updated ?? null,
    url: `${jiraBaseUrl()}/browse/${issueKey}`
  };
}

export async function createIssue({
  projectKey,
  summary,
  description,
  descriptionFormat = DEFAULT_RICH_TEXT_FORMAT,
  issueType = "Task",
  assignee,
  labels = [],
  parentIssueKey,
  linkedIssueKey,
  linkType = "Relates",
  linkDirection = "outward",
  fields: extraFields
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
    fields.description = toAdf(description, descriptionFormat);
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

  // Passthrough is applied last so an explicit `fields` entry wins over the convenience arguments.
  const { payload: passthroughFields, applied: appliedFields } = await buildFieldsPassthrough(extraFields);
  Object.assign(fields, passthroughFields);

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
    descriptionFormat: description === undefined ? null : descriptionFormat,
    appliedFields: appliedFields.length > 0 ? appliedFields : null,
    link: linkResult,
    warning: linkWarning,
    url: `${jiraBaseUrl()}/browse/${createdIssue.key}`
  };
}

export async function updateIssue(
  issueKey,
  {
    summary,
    description,
    descriptionFormat = DEFAULT_RICH_TEXT_FORMAT,
    assignee,
    labels,
    parentIssueKey,
    fields: extraFields
  } = {}
) {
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
    fields.description = toAdf(description, descriptionFormat);
  }
  if (labels !== undefined) {
    if (!Array.isArray(labels)) {
      throw new Error("labels must be an array when provided.");
    }
    fields.labels = labels.map((label) => String(label ?? "").trim()).filter(Boolean);
  }
  if (parentIssueKey !== undefined) {
    const normalizedParentIssueKey = String(parentIssueKey ?? "").trim().toUpperCase();
    fields.parent = normalizedParentIssueKey ? { key: normalizedParentIssueKey } : null;
  }
  if (assignee !== undefined) {
    // An empty assignee is the documented way to unassign an issue.
    fields.assignee =
      assignee === null || String(assignee).trim() === ""
        ? { accountId: null }
        : { accountId: await resolveUserAccountId(assignee) };
  }

  const { payload: passthroughFields, applied: appliedFields } = await buildFieldsPassthrough(extraFields);
  Object.assign(fields, passthroughFields);

  if (Object.keys(fields).length === 0) {
    throw new Error(
      "Provide at least one editable field: summary, description, assignee, labels, parent_issue_key, or fields."
    );
  }

  const client = createClient();
  await client.put(`/rest/api/3/issue/${encodeURIComponent(issueKey)}`, { fields });

  return {
    issueKey,
    updatedFields: Object.keys(fields),
    appliedFields: appliedFields.length > 0 ? appliedFields : null,
    url: `${jiraBaseUrl()}/browse/${issueKey}`
  };
}

function mapTransition(transition) {
  const transitionFields = transition.fields ?? {};
  const requiredFields = Object.entries(transitionFields)
    .filter(([, meta]) => meta?.required)
    .map(([fieldId, meta]) => ({
      fieldId,
      name: meta.name ?? fieldId,
      type: meta.schema?.type ?? null,
      hasDefaultValue: Boolean(meta.hasDefaultValue)
    }));

  return {
    id: transition.id,
    name: transition.name,
    to: transition.to?.name ?? null,
    toStatusId: transition.to?.id ?? null,
    statusCategory: transition.to?.statusCategory?.name ?? null,
    hasScreen: Boolean(transition.hasScreen),
    isAvailable: transition.isAvailable !== false,
    requiredFields,
    acceptsComment: Object.hasOwn(transitionFields, "comment")
  };
}

async function fetchTransitions(issueKey) {
  const client = createClient();
  const response = await client.get(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/transitions`, {
    params: { expand: "transitions.fields" }
  });

  return response.data?.transitions ?? [];
}

export async function getTransitions(issueKey) {
  if (!issueKey) {
    throw new Error("issue_key is required.");
  }

  const client = createClient();
  const [rawTransitions, issueResponse] = await Promise.all([
    fetchTransitions(issueKey),
    client.get(`/rest/api/3/issue/${encodeURIComponent(issueKey)}`, { params: { fields: "status" } })
  ]);

  return {
    issueKey,
    currentStatus: issueResponse.data?.fields?.status?.name ?? null,
    statusCategory: issueResponse.data?.fields?.status?.statusCategory?.name ?? null,
    transitions: rawTransitions.map(mapTransition),
    url: `${jiraBaseUrl()}/browse/${issueKey}`
  };
}

function resolveTransition(rawTransitions, requested) {
  const normalizedRequested = normalizeLookupValue(requested);
  if (!normalizedRequested) {
    throw new Error("transition is required: pass a transition id, transition name, or target status name.");
  }

  const byId = rawTransitions.find((transition) => normalizeLookupValue(transition.id) === normalizedRequested);
  if (byId) {
    return byId;
  }

  const matches = rawTransitions.filter(
    (transition) =>
      normalizeLookupValue(transition.name) === normalizedRequested ||
      normalizeLookupValue(transition.to?.name) === normalizedRequested
  );

  if (matches.length === 1) {
    return matches[0];
  }

  const available = rawTransitions
    .map((transition) => `${transition.name} -> ${transition.to?.name ?? "?"} (id ${transition.id})`)
    .join("; ");

  if (matches.length > 1) {
    throw new Error(`Transition "${requested}" is ambiguous. Available transitions: ${available}`);
  }

  throw new Error(
    `No transition matching "${requested}" is available from the issue's current status. Available transitions: ${available || "none"}`
  );
}

export async function transitionIssue(
  issueKey,
  { transition, fields: extraFields, comment, commentFormat = DEFAULT_RICH_TEXT_FORMAT } = {}
) {
  if (!issueKey) {
    throw new Error("issue_key is required.");
  }

  const rawTransitions = await fetchTransitions(issueKey);
  const resolvedTransition = resolveTransition(rawTransitions, transition);
  const mapped = mapTransition(resolvedTransition);

  const { payload: passthroughFields, applied: appliedFields } = await buildFieldsPassthrough(extraFields);

  const missingRequired = mapped.requiredFields.filter(
    (field) => !field.hasDefaultValue && !Object.hasOwn(passthroughFields, field.fieldId)
  );
  if (missingRequired.length > 0) {
    const details = missingRequired.map((field) => `${field.name} (${field.fieldId})`).join(", ");
    throw new Error(
      `Transition "${mapped.name}" requires these fields on its screen: ${details}. Pass them via the fields argument.`
    );
  }

  const payload = { transition: { id: resolvedTransition.id } };
  if (Object.keys(passthroughFields).length > 0) {
    payload.fields = passthroughFields;
  }

  // A workflow screen that takes a comment must receive it with the transition; otherwise post it
  // separately afterwards so a screen without a comment field cannot block the transition itself.
  const commentOnTransition = Boolean(comment) && mapped.acceptsComment;
  if (commentOnTransition) {
    payload.update = { comment: [{ add: { body: toAdf(comment, commentFormat) } }] };
  }

  const client = createClient();
  await client.post(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/transitions`, payload);

  let commentResult = commentOnTransition ? { addedWithTransition: true } : null;
  let commentWarning = null;
  if (comment && !commentOnTransition) {
    try {
      const added = await addIssueComment(issueKey, comment, commentFormat);
      commentResult = { addedWithTransition: false, commentId: added.commentId };
    } catch (error) {
      commentWarning = `Issue ${issueKey} was transitioned, but adding the comment failed: ${error.message}`;
    }
  }

  return {
    issueKey,
    transition: { id: resolvedTransition.id, name: mapped.name },
    status: mapped.to,
    statusCategory: mapped.statusCategory,
    appliedFields: appliedFields.length > 0 ? appliedFields : null,
    comment: commentResult,
    warning: commentWarning,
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
