# Orchestrator External MCP Server

Standalone MCP server (Node.js) that exposes minimal, composable tools for:

- SQL (Postgres or Azure SQL/SQL Server)
- Kubernetes (AKS-compatible kubeconfig)
- Redis
- RabbitMQ (management API)
- Azure Service Bus (queues, topics, dead-letter inspection)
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
│  ├─ serviceBus.js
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
│  ├─ serviceBusTools.js
│  └─ sqlTools.js
├─ docs/
│  └─ sinapsi-timesheet-import.md
├─ skills/
│  └─ sinapsi-timesheet-import/
│     ├─ SKILL.md
│     ├─ references/
│     │  └─ ui-procedure.md
│     └─ scripts/
│        ├─ balance_month.py
│        ├─ build_timesheet_xlsx.py
│        ├─ fetch_tempo_worklogs.mjs
│        ├─ sinapsi_skill.py
│        └─ write_worklogs.mjs
├─ .dockerignore
├─ .env.example
├─ Dockerfile
├─ package.json
└─ README.md
```

## Exposed MCP tools

- SQL
  - `run_query(query: string, connectionName?: string, databaseName?: string)` (read-only enforced unless `SQL_READ_ONLY=false`)
  - `list_tables(connectionName?: string, databaseName?: string)`
  - `list_databases(connectionName?: string)`
  - `list_sql_connections()`
- Kubernetes
  - `list_kube_clusters()`
  - `get_pods(namespace, clusterName?)`
  - `get_logs(pod, namespace, clusterName?)`
  - `describe_resource(type, name, namespace, clusterName?)`
- Redis
  - `get_key(key)`
  - `scan_keys(pattern)`
- RabbitMQ
  - `rabbitmq_list_queues(vhost, limit)`
  - `rabbitmq_get_queue(queue_name, vhost)`
  - `rabbitmq_search_queues(query?, use_regex?, dead_letter_only?, vhost?, limit?)`
  - `rabbitmq_consumer_health_report(vhost?, environment?, query?, use_regex?, include_dead_letter?, top_n?, warning_ready_messages?, critical_ready_messages?, warning_dead_letter_messages?, critical_dead_letter_messages?, warning_no_consumer_backlog_queues?, critical_no_consumer_backlog_queues?, warning_unacked_messages?, critical_unacked_messages?)`
  - `rabbitmq_dead_letter_report(vhost?, query?, use_regex?, only_with_messages?, limit?)`
  - `rabbitmq_backlog_report(vhost?, query?, use_regex?, include_dead_letter?, only_with_messages?, sort_by?, limit?)`
  - `rabbitmq_purge_queue(queue_name, vhost?)`
  - `rabbitmq_purge_dead_letter_queues(query?, use_regex?, vhost?, limit?, dry_run?)`
  - `rabbitmq_list_exchanges(vhost?, limit?)`
  - `rabbitmq_get_queue_bindings(queue_name, vhost?, limit?)`
  - `rabbitmq_get_messages(queue_name, vhost?, count?, requeue?, encoding?, truncate?)`
  - `rabbitmq_publish_to_queue(queue_name, payload, vhost?, persistent?, content_type?)`
- Azure Service Bus
  - `servicebus_list_namespaces()`
  - `servicebus_list_queues(namespace?, query?, use_regex?, limit?)`
  - `servicebus_get_queue(queue_name, namespace?)`
  - `servicebus_list_topics(namespace?, query?, use_regex?, limit?)`
  - `servicebus_list_subscriptions(topic_name, namespace?, limit?)`
  - `servicebus_peek_messages(queue_name? | topic_name + subscription_name, dead_letter?, count?, truncate?, namespace?)` (non-destructive peek)
  - `servicebus_dead_letter_report(namespace?, query?, use_regex?, only_with_messages?, include_subscriptions?, limit?)`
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
  - `post_pull_request_comment(pr_url?, organization_url?, project?, repository?, pull_request_id?, content, file_path?, line?, line_end?, side?)` when `AZURE_DEVOPS_ENABLE_WRITE_TOOLS=true`
  - `create_pull_request_thread(...)` when `AZURE_DEVOPS_ENABLE_WRITE_TOOLS=true`
  - `reply_to_pull_request_thread(...)` when `AZURE_DEVOPS_ENABLE_WRITE_TOOLS=true`
  - `reply_to_pull_request_comment(...)` when `AZURE_DEVOPS_ENABLE_WRITE_TOOLS=true`
  - `list_pull_request_comment_ids(pr_url?, organization_url?, project?, repository?, pull_request_id?)`
- Jira
  - `get_issue(issue_key)`
  - `search_issues(jql)`
  - `get_transitions(issue_key)` — workflow transitions available from the issue's current status, with the fields each transition screen requires
  - `list_fields(query?, type?, max_results?, refresh?)` — field id ↔ name map, so `customfield_*` ids can be resolved at runtime instead of hardcoded
  - `get_create_meta(project_key, issue_type?, only_required?, max_allowed_values?)` — required fields, real field ids and allowed values for a project's issue type
  - `create_issue(project_key, summary, description?, description_format?, issue_type?, assignee?, parent_issue_key?, linked_issue_key?, link_type?, link_direction?, labels?, fields?)` when `JIRA_ENABLE_WRITE_TOOLS=true`
  - `add_issue_comment(issue_key, comment, comment_format?)` when `JIRA_ENABLE_WRITE_TOOLS=true`
  - `update_issue(issue_key, summary?, description?, description_format?, assignee?, labels?, parent_issue_key?, fields?)` when `JIRA_ENABLE_WRITE_TOOLS=true`
  - `transition_issue(issue_key, transition, comment?, comment_format?, fields?)` when `JIRA_ENABLE_WRITE_TOOLS=true`

### Jira rich text and arbitrary fields

`description`, `comment` and the transition comment accept a `*_format` argument:

| Format | Behaviour |
| --- | --- |
| `markdown` (default) | Headings, bold/italic/strike, inline code, links and bare URLs, bullet and numbered lists (including nesting), fenced code blocks, blockquotes, rules and GitHub-style tables are converted to Atlassian Document Format. |
| `text` | Sent verbatim — markdown characters are not interpreted. |
| `adf` | A raw ADF document, passed through after validation. |

`create_issue`, `update_issue` and `transition_issue` take a `fields` object for anything without a
dedicated argument — priority, sprint, story points, components, environment, due date, resolution.
Keys are field ids or field names; bare values are shaped to match the field's type, while objects
and arrays of objects are sent exactly as given:

```json
{
  "project_key": "ADC1",
  "summary": "Retry poison messages",
  "description": "## Context\n\nThe worker **stops** after 3 failures.",
  "fields": {
    "priority": "High",
    "Story Points": 3,
    "Sprint": 1234,
    "components": ["Ingestion"],
    "duedate": "2026-08-14",
    "timetracking": { "originalEstimate": "3d" }
  }
}
```

Use `get_create_meta` to discover which fields a project actually accepts and `list_fields` to
resolve a name to its id — neither needs write access.
- Worklog / Tempo time logging
  - `get_worklog_daily_summary(from?, to?, backend?)` — time logged per day, broken down per ticket, so you can balance your daily hours (read-only)
  - `add_worklog(issue_key, time_spent, started?, comment?, backend?)` when `WORKLOG_ENABLE_WRITE_TOOLS=true`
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
- "get pods in payments namespace on dev cluster" -> call `get_pods` with `namespace: "payments", clusterName: "dev"`
- "query users table" -> call `run_query` with `query: "SELECT * FROM users LIMIT 50;"`
- "query users table in dev db" -> call `run_query` with `query: "SELECT * FROM users LIMIT 50;", connectionName: "dev"`
- "show accessible databases on prod sql" -> call `list_databases` with `connectionName: "prod"`
- "list tables in master on prod SQL server" -> call `list_tables` with `connectionName: "prod", databaseName: "master"`
- "run query in Reporting database" -> call `run_query` with `query: "SELECT TOP 50 * FROM dbo.Sales;", connectionName: "prod", databaseName: "Reporting"`
- "show RabbitMQ queues" -> call `rabbitmq_list_queues`
- "create consumer health report for development" -> call `rabbitmq_consumer_health_report` with `environment: "development"`
- "show dead-letter queues with messages" -> call `rabbitmq_dead_letter_report`
- "show top 20 queues with largest ready backlog" -> call `rabbitmq_backlog_report` with `sort_by: "messagesReady", limit: 20`
- "show queues with backlog but no consumers" -> call `rabbitmq_backlog_report` and inspect `totals.queuesWithBacklogAndNoConsumers`
- "show RabbitMQ exchanges" -> call `rabbitmq_list_exchanges`
- "show bindings for queue foo" -> call `rabbitmq_get_queue_bindings` with `queue_name: "foo"`
- "peek 3 messages from queue foo" -> call `rabbitmq_get_messages` with `queue_name: "foo", count: 3, requeue: true`
- "publish a test JSON message to queue foo" -> call `rabbitmq_publish_to_queue` with `queue_name: "foo", payload: "{\"ping\":true}", content_type: "application/json"`
- "find dead-letter queues for Dilax shard 15" -> call `rabbitmq_search_queues` with `query: "Dilax.*shard-15", use_regex: true, dead_letter_only: true`
- "preview purge for Dilax dead-letter queues" -> call `rabbitmq_purge_dead_letter_queues` with `query: "Dilax", dry_run: true`
- "purge Dilax dead-letter queues" -> call `rabbitmq_purge_dead_letter_queues` with `query: "Dilax", dry_run: false`
- "show Service Bus queues in dev" -> call `servicebus_list_queues` with `namespace: "dev"`
- "show Service Bus dead-letter messages in dev" -> call `servicebus_dead_letter_report` with `namespace: "dev"`
- "peek 5 messages from Service Bus queue foo" -> call `servicebus_peek_messages` with `queue_name: "foo", count: 5`
- "inspect the dead-letter queue of foo" -> call `servicebus_peek_messages` with `queue_name: "foo", dead_letter: true`
- "show subscriptions on topic orders" -> call `servicebus_list_subscriptions` with `topic_name: "orders"`
- "list blobs in onboarding container" -> call `azure_list_blobs` with `container_name: "onboarding"`
- "inspect Azure DevOps PR 7400" -> call `get_pull_request` with `pr_url` or explicit project/repository/id
- "show files changed in PR 7400" -> call `list_pull_request_changes`
- "get the source version of /src/app.js from PR 7400" -> call `get_pull_request_file` with `version_type: "source"`
- "compare both sides of /src/app.js in PR 7400" -> call `get_pull_request_diff`
- "summarize PR 7400 for review" -> call `summarize_pull_request_for_review`
- "show review threads on PR 7400" -> call `list_pull_request_threads`
- "show comment IDs for PR 7400" -> call `list_pull_request_comment_ids`
- "post a PR comment on PR 7400" -> call `post_pull_request_comment` with `content: "Looks good to me"`
- "post an inline comment on /src/app.js in PR 7400" -> call `post_pull_request_comment` with `content`, `file_path`, and `line`
- "reply to comment 12345 on PR 7400" -> call `reply_to_pull_request_comment` with `comment_id: 12345` and `content`
- "fetch Jira ticket ABC-123" -> call `get_issue` with `issue_key: "ABC-123"`
- "what can ABC-123 move to" -> call `get_transitions` with `issue_key: "ABC-123"`
- "move ABC-123 to In Progress" -> call `transition_issue` with `transition: "In Progress"`
- "what fields does a Story need in ADC1" -> call `get_create_meta` with `project_key: "ADC1"`, `issue_type: "Story"`
- "what is the Sprint field id" -> call `list_fields` with `query: "sprint"`
- "search Confluence for onboarding doc" -> call `search_pages` with `query: "onboarding"`
- "how much time did I log this week" -> call `get_worklog_daily_summary` (optionally `from`, `to`)
- "log 2 hours to ABC-123 for the PR I merged" -> call `add_worklog` with `issue_key: "ABC-123", time_spent: "2h", comment: "PR #7400"`
- "log time to the ticket in PR 7400" -> call `get_pull_request` (read title/branch for the `ABC-123` key), then `add_worklog` with that `issue_key`

## Worklog / Tempo time logging

These tools let you review how much time you have logged per day (per ticket) and add worklogs to Jira tickets — for example after creating a PR associated with a ticket you worked on.

- The PR -> ticket mapping is intentionally not automated: use the Azure DevOps PR tools (`get_pull_request`) to read the PR title/branch/description, extract the Jira key (e.g. `ABC-123`), then call `add_worklog`.
- `get_worklog_daily_summary` returns per-day totals with a `remainingHoursToTarget` field (target is `WORKLOG_HOURS_PER_DAY`), so you can balance how much to log per ticket across the day.
- Two backends are supported and selected per call via `backend` (default `WORKLOG_BACKEND`):
  - `jira` — native Jira worklogs via the existing `JIRA_*` credentials. No extra token. Tempo Cloud usually ingests these automatically.
  - `tempo` — Tempo Cloud REST API (`api.tempo.io/4`). Requires `TEMPO_API_TOKEN`; still uses `JIRA_*` to resolve your account id and numeric issue ids.
- `time_spent` accepts `2h`, `90m`, `1h30m`, `1.5h`, `1d` (1d = `WORKLOG_HOURS_PER_DAY`), or a bare number of hours.
- `started` accepts a date (`YYYY-MM-DD`, uses `WORKLOG_DEFAULT_START_TIME`) or a full ISO datetime; defaults to now.
- The write tool `add_worklog` is disabled unless `WORKLOG_ENABLE_WRITE_TOOLS=true`. The read summary is always available.

Note: for this account, logged time lives **only in Tempo**. Jira's native worklog API returns zero entries for every month (the integration does not mirror worklogs back into issues), so an empty `worklogAuthor = currentUser()` search is expected and is not evidence that nothing was logged. Use `backend: "tempo"` when reading a full month.

## Skills

Packaged, reusable workflows that sit alongside the MCP tools. Each one is a self-contained folder an agent can load by name; the scripts also run standalone.

- **`skills/sinapsi-timesheet-import/`** — turns a month of Tempo worklogs into a line-by-line specification for filling the Sinapsi activity report by hand in the browser: descriptions cleaned and translated, one activity type per ticket, a gap check that balances every working day to 8 h in Tempo first (blank days copied from the adjacent day, confirmed with the user), optional randomised daily hours that still reconcile to the Tempo total, and a verification block to check the result against.

  End-to-end runbook: [`docs/sinapsi-timesheet-import.md`](docs/sinapsi-timesheet-import.md). Browser mechanics (the parts that are not guessable): [`skills/sinapsi-timesheet-import/references/ui-procedure.md`](skills/sinapsi-timesheet-import/references/ui-procedure.md).

  ```bash
  cd skills/sinapsi-timesheet-import
  node scripts/fetch_tempo_worklogs.mjs 2026-08-01 2026-08-31 aug2026.json
  python scripts/balance_month.py aug2026.json --month 2026-08 --out-plan plan.json --out-balanced balanced.json
  node scripts/write_worklogs.mjs plan.json --apply     # after the user confirms the plan
  python scripts/build_timesheet_xlsx.py balanced.json aug2026.xlsx
  PYTHONIOENCODING=utf-8 python scripts/sinapsi_skill.py aug2026.xlsx \
      --project ADCOMMS --translate prompt --random-hours 1:12 --random-daily 4:12 > prompt.txt
  ```

## Security defaults

- Credentials are environment variables only.
- Shared tool authentication is available via `MCP_AUTH_TOKEN` and can be enforced with `MCP_AUTH_REQUIRED=true`.
- `SQL_READ_ONLY=true` by default.
- SQL tools support named MSSQL connections via `MSSQL_CONNECTIONS_JSON`; callers can route to a specific environment using `connectionName` (for example `dev` or `prod`) and can optionally target any accessible catalog/database via `databaseName`.
- Kubernetes tools support named cluster routing via `KUBE_CLUSTERS_JSON`; callers can route to a specific environment using `clusterName` (for example `dev` or `prod`).
- RabbitMQ queue operations use the Management API port (`15672` by default). The Prometheus stats port (`15692`) is metrics-only and cannot list/purge queues.
- Azure Service Bus tools are read-only: message inspection uses non-destructive peek (no receive/complete/purge). Listing entities requires a connection string with Manage rights (for example `RootManageSharedAccessKey`); named namespaces via `SERVICEBUS_CONNECTIONS_JSON` allow routing per environment with `namespace` (for example `dev`).
- Azure DevOps PR access is read-only and requires `AZURE_DEVOPS_PAT` or `AZURE_DEVOPS_BEARER_TOKEN`.
- Azure DevOps review write tools are disabled unless `AZURE_DEVOPS_ENABLE_WRITE_TOOLS=true` is set.
- Azure DevOps PR comments and review threads use the same underlying thread API; enable write tools to allow Copilot to post review comments directly.
- Jira and Confluence write tools are disabled unless `JIRA_ENABLE_WRITE_TOOLS=true` and/or `CONFLUENCE_ENABLE_WRITE_TOOLS=true` are set.
- The `add_worklog` write tool is disabled unless `WORKLOG_ENABLE_WRITE_TOOLS=true`; the read-only `get_worklog_daily_summary` is always available. The Tempo backend requires `TEMPO_API_TOKEN`.
- Secret payloads are not logged (basic key masking in server logs).

## Multiple SQL Server connections (dev/prod)

When `SQL_KIND=mssql`, you can configure multiple named SQL Server connections and select one per tool call.

Environment variables:

- `MSSQL_DEFAULT_CONNECTION` (for example `prod`)
- `MSSQL_CONNECTIONS_JSON` (JSON object keyed by connection name)

Example:

```bash
MSSQL_DEFAULT_CONNECTION=prod
MSSQL_CONNECTIONS_JSON={"prod":{"server":"prod.database.windows.net","port":1433,"database":"ADC_PROD_NTL","user":"sqladmin","password":"...","encrypt":true,"trustServerCertificate":false},"dev":{"server":"dev.database.windows.net","port":1433,"database":"ADC_DEV_NTL","user":"sqladmin","password":"...","encrypt":true,"trustServerCertificate":false}}
```

Caller behavior:

- Omit `connectionName` -> uses `MSSQL_DEFAULT_CONNECTION`.
- Provide `connectionName: "dev"` (or another configured name) -> routes query to that server.
- Optionally provide `databaseName: "SomeCatalog"` -> routes the call to that database on the selected SQL Server connection, using the same credentials.

## Multiple Kubernetes clusters (dev/prod/legacy)

You can configure multiple named Kubernetes targets and select one per tool call.

Environment variables:

- `KUBE_DEFAULT_CLUSTER` (for example `prod`)
- `KUBE_CLUSTERS_JSON` (JSON object keyed by cluster name)

Example:

```bash
KUBE_DEFAULT_CLUSTER=prod
KUBE_CLUSTERS_JSON={"prod":{"context":"ukspaks001"},"dev":{"context":"ukspaks001-dev"},"legacy":{"context":"adcomms-cluster","kubeConfigPath":"C:\\Users\\your-user\\.kube\\legacy-config"}}
```

Caller behavior:

- Omit `clusterName` -> uses `KUBE_DEFAULT_CLUSTER`.
- Provide `clusterName: "dev"` (or another configured name) -> routes call to that Kubernetes context/config.
- Call `list_kube_clusters` to discover available names and the current default.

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
