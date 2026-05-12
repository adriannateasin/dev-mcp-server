# Orchestrator External MCP Server

Standalone MCP server (Node.js) that exposes minimal, composable tools for:

- SQL (Postgres or Azure SQL/SQL Server)
- Kubernetes (AKS-compatible kubeconfig)
- Redis
- RabbitMQ (management API)
- Azure Blob/Table Storage
- Jira
- Azure DevOps pull requests
- Confluence

This server is read-only by default and can expose opt-in Jira and Confluence write tools when explicitly enabled via environment variables.

## Existing MCP-compatible tools found in your orchestrator project

From `C:\adcomms\ntl\projects\orchestrator`:

- **Aspire MCP tools** (resource status/log/trace tooling guidance in `AGENTS.md`)
- **Playwright MCP server** (noted in `AGENTS.md`)
- **Nx MCP server** (noted in `ADC.WebApp\.github\instructions\nx.instructions.md`)

## Folder structure

```text
mcp-server/
├─ config/
│  ├─ env.js
│  └─ logger.js
├─ connectors/
│  ├─ azureStorage.js
│  ├─ azureDevOps.js
│  ├─ confluence.js
│  ├─ jira.js
│  ├─ kubernetes.js
│  ├─ rabbitmq.js
│  ├─ redis.js
│  └─ sql.js
├─ server/
│  └─ index.js
├─ tools/
│  ├─ azureStorageTools.js
│  ├─ azureDevOpsTools.js
│  ├─ confluenceTools.js
│  ├─ healthTool.js
│  ├─ index.js
│  ├─ jiraTools.js
│  ├─ kubernetesTools.js
│  ├─ rabbitmqTools.js
│  ├─ redisTools.js
│  └─ sqlTools.js
├─ .dockerignore
├─ .env.example
├─ Dockerfile
├─ package.json
└─ README.md
```

## Exposed MCP tools

- SQL
  - `run_query(query: string)` (read-only enforced unless `SQL_READ_ONLY=false`)
  - `list_tables()`
- Kubernetes
  - `get_pods(namespace)`
  - `get_logs(pod, namespace)`
  - `describe_resource(type, name, namespace)`
- Redis
  - `get_key(key)`
  - `scan_keys(pattern)`
- RabbitMQ
  - `rabbitmq_list_queues(vhost, limit)`
  - `rabbitmq_get_queue(queue_name, vhost)`
- Azure Blob + Table Storage
  - `azure_list_blob_containers(limit)`
  - `azure_list_blobs(container_name, prefix, limit)`
  - `azure_get_blob_properties(container_name, blob_name)`
  - `azure_list_storage_tables(limit)`
  - `azure_query_table_entities(table_name, filter, select, limit)`
- Azure DevOps pull requests
  - `get_pull_request(pr_url?, organization_url?, project?, repository?, pull_request_id?)`
  - `list_pull_request_changes(pr_url?, organization_url?, project?, repository?, pull_request_id?, top?, skip?)`
  - `get_pull_request_file(pr_url?, organization_url?, project?, repository?, pull_request_id?, path, version_type)`
  - `list_pull_request_threads(pr_url?, organization_url?, project?, repository?, pull_request_id?)`
  - `get_pull_request_diff(pr_url?, organization_url?, project?, repository?, pull_request_id?, path)`
  - `summarize_pull_request_for_review(pr_url?, organization_url?, project?, repository?, pull_request_id?, max_files?)`
  - `create_pull_request_thread(...)` when `AZURE_DEVOPS_ENABLE_WRITE_TOOLS=true`
  - `reply_to_pull_request_thread(...)` when `AZURE_DEVOPS_ENABLE_WRITE_TOOLS=true`
- Jira
  - `get_issue(issue_key)`
  - `search_issues(jql)`
  - `create_issue(project_key, summary, description?, issue_type?, assignee?, parent_issue_key?, linked_issue_key?, link_type?, link_direction?, labels?)` when `JIRA_ENABLE_WRITE_TOOLS=true`
  - `add_issue_comment(issue_key, comment)` when `JIRA_ENABLE_WRITE_TOOLS=true`
  - `update_issue(issue_key, summary?, description?)` when `JIRA_ENABLE_WRITE_TOOLS=true`
- Confluence
  - `search_pages(query)`
  - `get_page(page_id)`
  - `update_page(page_id, title?, content?)` when `CONFLUENCE_ENABLE_WRITE_TOOLS=true`
- Bonus
  - `health_check()`

## Setup (local)

1. Create and edit env file:

```bash
cp .env.example .env
```

2. Install and start:

```bash
npm install
npm start
```

The server runs over stdio (MCP transport), which is what Claude expects.

## Setup (Docker)

Build:

```bash
docker build -t orchestrator-external-mcp:latest .
```

Run with env:

```bash
docker run --rm -i --env-file .env orchestrator-external-mcp:latest
```

If using local kubeconfig in Docker, mount it and set `KUBE_CONFIG_PATH` accordingly.

## Connect to Claude MCP

Add this server to your Claude MCP config (example for Claude Desktop):

`%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "orchestrator-external": {
      "command": "node",
      "args": ["C:\\adcomms\\ai\\mcp-server\\server\\index.js"],
      "env": {
        "MCP_LOG_LEVEL": "info",
        "SQL_KIND": "postgres",
        "SQL_READ_ONLY": "true",
        "POSTGRES_URL": "postgres://username:password@localhost:5432/database_name",
        "KUBE_CONFIG_PATH": "C:\\Users\\your-user\\.kube\\config",
        "REDIS_URL": "redis://localhost:6379",
        "RABBITMQ_MANAGEMENT_URL": "http://localhost:15672",
        "RABBITMQ_USERNAME": "guest",
        "RABBITMQ_PASSWORD": "guest",
        "RABBITMQ_VHOST": "/",
        "AZURE_STORAGE_CONNECTION_STRING": "DefaultEndpointsProtocol=https;AccountName=...;AccountKey=...;EndpointSuffix=core.windows.net",
        "AZURE_STORAGE_DEFAULT_CONTAINER": "my-container",
        "AZURE_TABLE_DEFAULT_NAME": "MyTable",
        "AZURE_DEVOPS_ORGANIZATION_URL": "https://dev.azure.com/adcomms",
        "AZURE_DEVOPS_DEFAULT_PROJECT": "CCB-CCTV",
        "AZURE_DEVOPS_PAT": "your_pat",
        "AZURE_DEVOPS_ENABLE_WRITE_TOOLS": "false",
        "JIRA_BASE_URL": "https://your-domain.atlassian.net",
        "JIRA_EMAIL": "you@example.com",
        "JIRA_API_TOKEN": "your_token",
        "JIRA_ENABLE_WRITE_TOOLS": "false",
        "CONFLUENCE_BASE_URL": "https://your-domain.atlassian.net/wiki",
        "CONFLUENCE_EMAIL": "you@example.com",
        "CONFLUENCE_API_TOKEN": "your_token",
        "CONFLUENCE_ENABLE_WRITE_TOOLS": "false"
      }
    }
  }
}
```

Docker-based MCP config example:

```json
{
  "mcpServers": {
    "orchestrator-external-docker": {
      "command": "docker",
      "args": ["run", "--rm", "-i", "--env-file", "C:\\adcomms\\ai\\mcp-server\\.env", "orchestrator-external-mcp:latest"]
    }
  }
}
```

## Example tool calls

- "get pods in prod" -> call `get_pods` with `namespace: "prod"`
- "query users table" -> call `run_query` with `query: "SELECT * FROM users LIMIT 50;"`
- "show RabbitMQ queues" -> call `rabbitmq_list_queues`
- "list blobs in onboarding container" -> call `azure_list_blobs` with `container_name: "onboarding"`
- "inspect Azure DevOps PR 7400" -> call `get_pull_request` with `pr_url` or explicit project/repository/id
- "show files changed in PR 7400" -> call `list_pull_request_changes`
- "get the source version of /src/app.js from PR 7400" -> call `get_pull_request_file` with `version_type: "source"`
- "compare both sides of /src/app.js in PR 7400" -> call `get_pull_request_diff`
- "summarize PR 7400 for review" -> call `summarize_pull_request_for_review`
- "show review threads on PR 7400" -> call `list_pull_request_threads`
- "fetch Jira ticket ABC-123" -> call `get_issue` with `issue_key: "ABC-123"`
- "search Confluence for onboarding doc" -> call `search_pages` with `query: "onboarding"`

## Security defaults

- Credentials are environment variables only.
- Shared tool authentication is available via `MCP_AUTH_TOKEN` and can be enforced with `MCP_AUTH_REQUIRED=true`.
- `SQL_READ_ONLY=true` by default.
- Azure DevOps PR access is read-only and requires `AZURE_DEVOPS_PAT` or `AZURE_DEVOPS_BEARER_TOKEN`.
- Azure DevOps review write tools are disabled unless `AZURE_DEVOPS_ENABLE_WRITE_TOOLS=true` is set.
- Jira and Confluence write tools are disabled unless `JIRA_ENABLE_WRITE_TOOLS=true` and/or `CONFLUENCE_ENABLE_WRITE_TOOLS=true` are set.
- Secret payloads are not logged (basic key masking in server logs).

## MCP tool authentication

Because this server uses MCP over stdio, there is no HTTP middleware layer for bearer auth. Instead, the server can require a shared secret on every tool call.

### Configure authentication

Add the following variables to `.env`:

```bash
MCP_AUTH_REQUIRED=true
MCP_AUTH_TOKEN=replace-with-a-long-random-secret
```

- If `MCP_AUTH_TOKEN` is set, every MCP tool call must include `auth_token`.
- If `MCP_AUTH_REQUIRED=true` is set without `MCP_AUTH_TOKEN`, the server fails fast on startup.
- When authentication is disabled, `auth_token` remains optional for backward compatibility.

### Example Claude MCP config

```json
{
  "mcpServers": {
    "orchestrator-external": {
      "command": "node",
      "args": ["C:\\adcomms\\ai\\mcp-server\\server\\index.js"],
      "env": {
        "MCP_AUTH_REQUIRED": "true",
        "MCP_AUTH_TOKEN": "replace-with-a-long-random-secret"
      }
    }
  }
}
```

### Example tool payload

Every tool call should include the shared secret:

```json
{
  "query": "SELECT * FROM users LIMIT 10;",
  "auth_token": "replace-with-a-long-random-secret"
}
```

## Shorter tool responses for Codex-style clients

Some MCP clients do better when tool outputs are compact and bounded. This server now supports response shaping at the transport layer so large result sets, long logs, and verbose JSON do not balloon every reply.

### Recommended settings

```bash
MCP_COMPACT_TOOL_RESPONSES=true
MCP_MAX_TOOL_ARRAY_ITEMS=25
MCP_MAX_TOOL_STRING_LENGTH=4000
MCP_MAX_TOOL_RESPONSE_CHARS=12000
```

What these do:

- `MCP_COMPACT_TOOL_RESPONSES=true` removes pretty-print indentation and trims oversized arrays/strings.
- `MCP_MAX_TOOL_ARRAY_ITEMS` limits large arrays such as SQL rows, pods, blobs, queues, and issues.
- `MCP_MAX_TOOL_STRING_LENGTH` trims very long strings such as logs or large text fields.
- `MCP_MAX_TOOL_RESPONSE_CHARS` adds a final hard cap so the server never emits extremely long text payloads.

When truncation happens, the response stays valid JSON and includes explicit markers like `_truncated`, `omittedItems`, or a top-level `truncated` preview payload.

## Logging and error handling

- Every tool call is logged to stderr as structured JSON.
- Tool failures return MCP tool errors instead of crashing the process.
- Global handlers are included for unhandled promise rejections and uncaught exceptions.
