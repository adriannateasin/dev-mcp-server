import { env } from "../config/env.js";
import { createJsonClient, getBasicOrBearerHeaders, trimTrailingSlash } from "./http.js";

const SECONDS_PER_HOUR = 3600;
const UNIT_SECONDS = {
  d: env.WORKLOG_HOURS_PER_DAY * SECONDS_PER_HOUR,
  h: SECONDS_PER_HOUR,
  m: 60
};

const myselfCache = { value: null };
const issueByKeyCache = new Map();
const issueByIdCache = new Map();

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

function ensureJiraConfigured() {
  if (!env.JIRA_BASE_URL) {
    throw new Error("JIRA_BASE_URL is required for worklog tools.");
  }
}

function jiraBaseUrl() {
  return trimTrailingSlash(env.JIRA_BASE_URL);
}

function jiraClient() {
  ensureJiraConfigured();
  return createJsonClient({
    baseURL: jiraBaseUrl(),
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

function tempoClient() {
  if (!env.TEMPO_API_TOKEN) {
    throw new Error("TEMPO_API_TOKEN is required when using the Tempo worklog backend.");
  }
  return createJsonClient({
    baseURL: trimTrailingSlash(env.TEMPO_BASE_URL),
    headers: {
      Authorization: `Bearer ${env.TEMPO_API_TOKEN}`,
      "Content-Type": "application/json"
    }
  });
}

function resolveBackend(backend) {
  const normalized = String(backend ?? env.WORKLOG_BACKEND ?? "jira").trim().toLowerCase();
  if (!["jira", "tempo"].includes(normalized)) {
    throw new Error('backend must be either "jira" or "tempo".');
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// Parsing / formatting helpers
// ---------------------------------------------------------------------------

// Accepts "2h", "90m", "1h30m", "1.5h", "1d 2h", or a bare number (interpreted as hours).
export function parseTimeSpentToSeconds(input) {
  if (input === undefined || input === null || String(input).trim() === "") {
    throw new Error("time_spent is required.");
  }

  if (typeof input === "number") {
    if (!Number.isFinite(input) || input <= 0) {
      throw new Error("time_spent must be a positive number of hours.");
    }
    return Math.round(input * SECONDS_PER_HOUR);
  }

  const raw = String(input).trim().toLowerCase();

  // Bare number -> hours (e.g. "2" or "1.5").
  if (/^\d+(\.\d+)?$/.test(raw)) {
    return Math.round(Number.parseFloat(raw) * SECONDS_PER_HOUR);
  }

  const regex = /(\d+(?:\.\d+)?)\s*(d|h|m)/g;
  let match;
  let total = 0;
  let matched = false;
  while ((match = regex.exec(raw)) !== null) {
    matched = true;
    total += Number.parseFloat(match[1]) * UNIT_SECONDS[match[2]];
  }

  if (!matched) {
    throw new Error(
      `Could not parse time_spent "${input}". Use formats like "2h", "90m", "1h30m", "1.5h", or "1d".`
    );
  }

  return Math.round(total);
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function formatTimezoneOffset(date) {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absolute = Math.abs(offsetMinutes);
  return `${sign}${pad(Math.floor(absolute / 60))}${pad(absolute % 60)}`;
}

// Resolves a started date/datetime into a local Date object.
function resolveStartDate(input) {
  if (input === undefined || input === null || String(input).trim() === "") {
    return new Date();
  }

  const raw = String(input).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    // Date only -> use the configured default start time, interpreted as local time.
    const date = new Date(`${raw}T${env.WORKLOG_DEFAULT_START_TIME}`);
    if (Number.isNaN(date.getTime())) {
      throw new Error(`started "${input}" is not a valid date.`);
    }
    return date;
  }

  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`started "${input}" is not a valid date or datetime.`);
  }
  return date;
}

function toJiraStarted(date) {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.000${formatTimezoneOffset(date)}`
  );
}

function toLocalDateString(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function toLocalTimeString(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function startedToDateString(started) {
  // Jira worklog.started looks like "2026-06-25T09:00:00.000+0000"; take the date component.
  const text = String(started ?? "");
  return text.length >= 10 ? text.slice(0, 10) : text;
}

function secondsToHours(seconds) {
  return Math.round((seconds / SECONDS_PER_HOUR) * 100) / 100;
}

function defaultDateRange({ from, to }) {
  const toDate = to ? resolveStartDate(to) : new Date();
  const fromDate = from
    ? resolveStartDate(from)
    : new Date(toDate.getTime() - Math.max(env.WORKLOG_DEFAULT_LOOKBACK_DAYS - 1, 0) * 24 * SECONDS_PER_HOUR * 1000);

  return {
    fromDate: toLocalDateString(fromDate),
    toDate: toLocalDateString(toDate)
  };
}

// ---------------------------------------------------------------------------
// Jira lookups
// ---------------------------------------------------------------------------

async function getMyself() {
  if (myselfCache.value) {
    return myselfCache.value;
  }
  const client = jiraClient();
  const response = await client.get("/rest/api/3/myself");
  myselfCache.value = response.data;
  return myselfCache.value;
}

async function resolveMyAccountId() {
  const myself = await getMyself();
  if (!myself?.accountId) {
    throw new Error("Unable to resolve the authenticated Jira account id.");
  }
  return myself.accountId;
}

async function resolveIssueByKey(issueKey) {
  const normalized = String(issueKey ?? "").trim().toUpperCase();
  if (!normalized) {
    throw new Error("issue_key is required.");
  }
  if (issueByKeyCache.has(normalized)) {
    return issueByKeyCache.get(normalized);
  }

  const client = jiraClient();
  const response = await client.get(`/rest/api/3/issue/${encodeURIComponent(normalized)}`, {
    params: { fields: "summary" }
  });

  const issue = {
    id: String(response.data?.id ?? ""),
    key: response.data?.key ?? normalized,
    summary: response.data?.fields?.summary ?? null
  };
  issueByKeyCache.set(normalized, issue);
  issueByIdCache.set(issue.id, issue);
  return issue;
}

async function resolveIssueById(issueId) {
  const normalized = String(issueId ?? "").trim();
  if (!normalized) {
    return { id: normalized, key: null, summary: null };
  }
  if (issueByIdCache.has(normalized)) {
    return issueByIdCache.get(normalized);
  }

  const client = jiraClient();
  try {
    const response = await client.get(`/rest/api/3/issue/${encodeURIComponent(normalized)}`, {
      params: { fields: "summary" }
    });
    const issue = {
      id: normalized,
      key: response.data?.key ?? null,
      summary: response.data?.fields?.summary ?? null
    };
    issueByIdCache.set(normalized, issue);
    if (issue.key) {
      issueByKeyCache.set(issue.key.toUpperCase(), issue);
    }
    return issue;
  } catch {
    const issue = { id: normalized, key: null, summary: null };
    issueByIdCache.set(normalized, issue);
    return issue;
  }
}

function createAdfComment(text) {
  const normalized = String(text ?? "").trim();
  if (!normalized) {
    return undefined;
  }
  return {
    type: "doc",
    version: 1,
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: normalized }]
      }
    ]
  };
}

// ---------------------------------------------------------------------------
// Write: add a worklog
// ---------------------------------------------------------------------------

export async function addWorklog({ issueKey, timeSpent, started, comment, backend } = {}) {
  const resolvedBackend = resolveBackend(backend);
  const timeSpentSeconds = parseTimeSpentToSeconds(timeSpent);
  if (timeSpentSeconds < 60) {
    throw new Error("time_spent must be at least 1 minute (Jira/Tempo minimum).");
  }

  const startDate = resolveStartDate(started);
  const issue = await resolveIssueByKey(issueKey);

  if (resolvedBackend === "tempo") {
    return addTempoWorklog({ issue, timeSpentSeconds, startDate, comment });
  }
  return addJiraWorklog({ issue, timeSpentSeconds, startDate, comment });
}

async function addJiraWorklog({ issue, timeSpentSeconds, startDate, comment }) {
  const client = jiraClient();
  const body = {
    timeSpentSeconds,
    started: toJiraStarted(startDate)
  };
  const adfComment = createAdfComment(comment);
  if (adfComment) {
    body.comment = adfComment;
  }

  const response = await client.post(
    `/rest/api/3/issue/${encodeURIComponent(issue.key)}/worklog`,
    body
  );
  const created = response.data ?? {};

  return {
    backend: "jira",
    worklogId: created.id ?? null,
    issueKey: issue.key,
    issueSummary: issue.summary,
    timeSpentSeconds,
    timeSpentHours: secondsToHours(timeSpentSeconds),
    started: created.started ?? body.started,
    author: created.author?.displayName ?? null,
    url: `${jiraBaseUrl()}/browse/${issue.key}`
  };
}

async function addTempoWorklog({ issue, timeSpentSeconds, startDate, comment }) {
  if (!issue.id) {
    throw new Error(`Unable to resolve a numeric Jira issue id for ${issue.key}; Tempo requires it.`);
  }
  const authorAccountId = await resolveMyAccountId();
  const client = tempoClient();
  const body = {
    authorAccountId,
    issueId: Number.parseInt(issue.id, 10),
    timeSpentSeconds,
    startDate: toLocalDateString(startDate),
    startTime: toLocalTimeString(startDate),
    description: String(comment ?? "").trim() || `Work on ${issue.key}`
  };

  const response = await client.post("/worklogs", body);
  const created = response.data ?? {};

  return {
    backend: "tempo",
    worklogId: created.tempoWorklogId ?? null,
    issueKey: issue.key,
    issueSummary: issue.summary,
    timeSpentSeconds,
    timeSpentHours: secondsToHours(timeSpentSeconds),
    started: `${body.startDate}T${body.startTime}`,
    description: body.description
  };
}

// ---------------------------------------------------------------------------
// Read: daily summary of logged time
// ---------------------------------------------------------------------------

export async function getWorklogDailySummary({ from, to, backend } = {}) {
  const resolvedBackend = resolveBackend(backend);
  const { fromDate, toDate } = defaultDateRange({ from, to });

  const entries =
    resolvedBackend === "tempo"
      ? await fetchTempoWorklogs({ fromDate, toDate })
      : await fetchJiraWorklogs({ fromDate, toDate });

  return summarizeByDay({ backend: resolvedBackend, fromDate, toDate, entries });
}

// Normalized entry shape: { date, issueKey, issueSummary, seconds }
function summarizeByDay({ backend, fromDate, toDate, entries }) {
  const dayMap = new Map();
  let grandTotalSeconds = 0;

  for (const entry of entries) {
    if (entry.date < fromDate || entry.date > toDate) {
      continue;
    }
    grandTotalSeconds += entry.seconds;

    if (!dayMap.has(entry.date)) {
      dayMap.set(entry.date, { totalSeconds: 0, issues: new Map() });
    }
    const day = dayMap.get(entry.date);
    day.totalSeconds += entry.seconds;

    const issueKey = entry.issueKey ?? `issue:${entry.issueId ?? "unknown"}`;
    if (!day.issues.has(issueKey)) {
      day.issues.set(issueKey, { issueKey: entry.issueKey, issueSummary: entry.issueSummary, seconds: 0, worklogCount: 0 });
    }
    const issue = day.issues.get(issueKey);
    issue.seconds += entry.seconds;
    issue.worklogCount += 1;
    if (!issue.issueSummary && entry.issueSummary) {
      issue.issueSummary = entry.issueSummary;
    }
  }

  const days = [...dayMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, day]) => ({
      date,
      totalSeconds: day.totalSeconds,
      totalHours: secondsToHours(day.totalSeconds),
      byIssue: [...day.issues.values()]
        .sort((left, right) => right.seconds - left.seconds)
        .map((issue) => ({
          issueKey: issue.issueKey,
          issueSummary: issue.issueSummary,
          seconds: issue.seconds,
          hours: secondsToHours(issue.seconds),
          worklogCount: issue.worklogCount
        }))
    }));

  const targetHours = env.WORKLOG_HOURS_PER_DAY;
  return {
    backend,
    from: fromDate,
    to: toDate,
    targetHoursPerDay: targetHours,
    grandTotalSeconds,
    grandTotalHours: secondsToHours(grandTotalSeconds),
    days: days.map((day) => ({
      ...day,
      remainingHoursToTarget: Math.round((targetHours - day.totalHours) * 100) / 100
    }))
  };
}

async function searchAllIssueKeys(jql, maxPages = 10) {
  const client = jiraClient();
  const keys = [];
  let nextPageToken;

  for (let page = 0; page < maxPages; page += 1) {
    const response = await client.post("/rest/api/3/search/jql", {
      jql,
      maxResults: 100,
      fields: ["summary"],
      ...(nextPageToken ? { nextPageToken } : {})
    });
    const data = response.data ?? {};
    for (const issue of data.issues ?? []) {
      keys.push({ key: issue.key, summary: issue.fields?.summary ?? null });
    }
    if (data.isLast || !data.nextPageToken) {
      break;
    }
    nextPageToken = data.nextPageToken;
  }

  return keys;
}

async function fetchJiraWorklogs({ fromDate, toDate }) {
  const accountId = await resolveMyAccountId();
  const jql = `worklogAuthor = currentUser() AND worklogDate >= "${fromDate}" AND worklogDate <= "${toDate}"`;
  const issues = await searchAllIssueKeys(jql);

  const startedAfterMs = new Date(`${fromDate}T00:00:00`).getTime() - 1;
  const startedBeforeMs = new Date(`${toDate}T23:59:59`).getTime() + 1;

  const client = jiraClient();
  const entries = [];

  for (const issue of issues) {
    const response = await client.get(`/rest/api/3/issue/${encodeURIComponent(issue.key)}/worklog`, {
      params: {
        startedAfter: startedAfterMs,
        startedBefore: startedBeforeMs
      }
    });
    const worklogs = response.data?.worklogs ?? [];
    for (const worklog of worklogs) {
      if (worklog.author?.accountId && worklog.author.accountId !== accountId) {
        continue;
      }
      const date = startedToDateString(worklog.started);
      if (date < fromDate || date > toDate) {
        continue;
      }
      entries.push({
        date,
        issueKey: issue.key,
        issueSummary: issue.summary,
        seconds: Number(worklog.timeSpentSeconds ?? 0)
      });
    }
  }

  return entries;
}

async function fetchTempoWorklogs({ fromDate, toDate }) {
  const accountId = await resolveMyAccountId();
  const client = tempoClient();
  const entries = [];
  const limit = 1000;
  let offset = 0;

  for (let page = 0; page < 20; page += 1) {
    const response = await client.get(`/worklogs/user/${encodeURIComponent(accountId)}`, {
      params: { from: fromDate, to: toDate, limit, offset }
    });
    const data = response.data ?? {};
    const results = data.results ?? [];

    for (const worklog of results) {
      const issueId = worklog.issue?.id ?? worklog.issue?.issueId;
      const issue = issueId ? await resolveIssueById(issueId) : { key: null, summary: null };
      entries.push({
        date: worklog.startDate ?? startedToDateString(worklog.startDate),
        issueId,
        issueKey: issue.key,
        issueSummary: issue.summary,
        seconds: Number(worklog.timeSpentSeconds ?? 0)
      });
    }

    if (results.length < limit || !data.metadata?.next) {
      break;
    }
    offset += limit;
  }

  return entries;
}
