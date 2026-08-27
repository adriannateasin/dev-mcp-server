import dotenv from "dotenv";

dotenv.config();

function asBool(value, fallback) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function asInt(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asJsonObject(value, fallback) {
  if (!value) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export const env = {
  MCP_LOG_LEVEL: process.env.MCP_LOG_LEVEL ?? "info",
  MCP_AUTH_REQUIRED: asBool(process.env.MCP_AUTH_REQUIRED, false),
  MCP_AUTH_TOKEN: process.env.MCP_AUTH_TOKEN,
  MCP_COMPACT_TOOL_RESPONSES: asBool(process.env.MCP_COMPACT_TOOL_RESPONSES, true),
  MCP_MAX_TOOL_ARRAY_ITEMS: asInt(process.env.MCP_MAX_TOOL_ARRAY_ITEMS, 25),
  MCP_MAX_TOOL_STRING_LENGTH: asInt(process.env.MCP_MAX_TOOL_STRING_LENGTH, 4000),
  MCP_MAX_TOOL_RESPONSE_CHARS: asInt(process.env.MCP_MAX_TOOL_RESPONSE_CHARS, 12000),

  SQL_KIND: (process.env.SQL_KIND ?? "postgres").toLowerCase(),
  SQL_READ_ONLY: asBool(process.env.SQL_READ_ONLY, true),
  POSTGRES_URL: process.env.POSTGRES_URL,
  MSSQL_SERVER: process.env.MSSQL_SERVER,
  MSSQL_PORT: asInt(process.env.MSSQL_PORT, 1433),
  MSSQL_DATABASE: process.env.MSSQL_DATABASE,
  MSSQL_USER: process.env.MSSQL_USER,
  MSSQL_PASSWORD: process.env.MSSQL_PASSWORD,
  MSSQL_ENCRYPT: asBool(process.env.MSSQL_ENCRYPT, true),
  MSSQL_TRUST_SERVER_CERT: asBool(process.env.MSSQL_TRUST_SERVER_CERT, false),
  MSSQL_DEFAULT_CONNECTION: process.env.MSSQL_DEFAULT_CONNECTION ?? "default",
  MSSQL_CONNECTIONS: asJsonObject(process.env.MSSQL_CONNECTIONS_JSON, {}),

  KUBE_CONFIG_PATH: process.env.KUBE_CONFIG_PATH,
  KUBE_CONTEXT: process.env.KUBE_CONTEXT,
  KUBE_DEFAULT_CLUSTER: process.env.KUBE_DEFAULT_CLUSTER ?? "default",
  KUBE_CLUSTERS: asJsonObject(process.env.KUBE_CLUSTERS_JSON, {}),
  K8S_LOG_TAIL_LINES: asInt(process.env.K8S_LOG_TAIL_LINES, 200),

  REDIS_URL: process.env.REDIS_URL,

  RABBITMQ_MANAGEMENT_URL: process.env.RABBITMQ_MANAGEMENT_URL,
  RABBITMQ_USERNAME: process.env.RABBITMQ_USERNAME,
  RABBITMQ_PASSWORD: process.env.RABBITMQ_PASSWORD,
  RABBITMQ_VHOST: process.env.RABBITMQ_VHOST ?? "/",

  SERVICEBUS_CONNECTION_STRING: process.env.SERVICEBUS_CONNECTION_STRING,
  SERVICEBUS_DEFAULT_NAMESPACE: process.env.SERVICEBUS_DEFAULT_NAMESPACE ?? "default",
  SERVICEBUS_CONNECTIONS: asJsonObject(process.env.SERVICEBUS_CONNECTIONS_JSON, {}),

  AZURE_STORAGE_CONNECTION_STRING: process.env.AZURE_STORAGE_CONNECTION_STRING,
  AZURE_STORAGE_DEFAULT_CONTAINER: process.env.AZURE_STORAGE_DEFAULT_CONTAINER,
  AZURE_TABLE_DEFAULT_NAME: process.env.AZURE_TABLE_DEFAULT_NAME,

  JIRA_BASE_URL: process.env.JIRA_BASE_URL,
  JIRA_EMAIL: process.env.JIRA_EMAIL,
  JIRA_API_TOKEN: process.env.JIRA_API_TOKEN,
  JIRA_BEARER_TOKEN: process.env.JIRA_BEARER_TOKEN,
  JIRA_ENABLE_WRITE_TOOLS: asBool(process.env.JIRA_ENABLE_WRITE_TOOLS, false),
  JIRA_DEFAULT_MAX_RESULTS: asInt(process.env.JIRA_DEFAULT_MAX_RESULTS, 20),

  AZURE_DEVOPS_ORGANIZATION: process.env.AZURE_DEVOPS_ORGANIZATION,
  AZURE_DEVOPS_ORGANIZATION_URL: process.env.AZURE_DEVOPS_ORGANIZATION_URL,
  AZURE_DEVOPS_DEFAULT_PROJECT: process.env.AZURE_DEVOPS_DEFAULT_PROJECT,
  AZURE_DEVOPS_DEFAULT_REPOSITORY: process.env.AZURE_DEVOPS_DEFAULT_REPOSITORY,
  AZURE_DEVOPS_PAT: process.env.AZURE_DEVOPS_PAT,
  AZURE_DEVOPS_BEARER_TOKEN: process.env.AZURE_DEVOPS_BEARER_TOKEN,
  AZURE_DEVOPS_DEFAULT_TOP: asInt(process.env.AZURE_DEVOPS_DEFAULT_TOP, 100),
  AZURE_DEVOPS_ENABLE_WRITE_TOOLS: asBool(process.env.AZURE_DEVOPS_ENABLE_WRITE_TOOLS, false),
  AZURE_DEVOPS_REVIEW_SUMMARY_MAX_FILES: asInt(process.env.AZURE_DEVOPS_REVIEW_SUMMARY_MAX_FILES, 20),

  // Worklog / Tempo time logging. Reuses JIRA_* credentials for issue/account resolution
  // and for the native Jira worklog backend. The Tempo backend additionally needs TEMPO_API_TOKEN.
  WORKLOG_BACKEND: (process.env.WORKLOG_BACKEND ?? "jira").toLowerCase(),
  WORKLOG_ENABLE_WRITE_TOOLS: asBool(process.env.WORKLOG_ENABLE_WRITE_TOOLS, false),
  WORKLOG_DEFAULT_LOOKBACK_DAYS: asInt(process.env.WORKLOG_DEFAULT_LOOKBACK_DAYS, 7),
  WORKLOG_HOURS_PER_DAY: asInt(process.env.WORKLOG_HOURS_PER_DAY, 8),
  WORKLOG_DEFAULT_START_TIME: process.env.WORKLOG_DEFAULT_START_TIME ?? "09:00:00",
  TEMPO_API_TOKEN: process.env.TEMPO_API_TOKEN,
  TEMPO_BASE_URL: process.env.TEMPO_BASE_URL ?? "https://api.tempo.io/4",

  CONFLUENCE_BASE_URL: process.env.CONFLUENCE_BASE_URL,
  CONFLUENCE_EMAIL: process.env.CONFLUENCE_EMAIL,
  CONFLUENCE_API_TOKEN: process.env.CONFLUENCE_API_TOKEN,
  CONFLUENCE_BEARER_TOKEN: process.env.CONFLUENCE_BEARER_TOKEN,
  CONFLUENCE_ENABLE_WRITE_TOOLS: asBool(process.env.CONFLUENCE_ENABLE_WRITE_TOOLS, false),
  CONFLUENCE_DEFAULT_LIMIT: asInt(process.env.CONFLUENCE_DEFAULT_LIMIT, 20)
};
