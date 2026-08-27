import { listConnections, listDatabases, listTables, runQuery } from "../connectors/sql.js";
import { env } from "../config/env.js";
import { defineTool } from "./helpers.js";

export const sqlTools = [
  defineTool({
    name: "run_query",
    description:
      "Run a SQL query against the configured database (or an explicitly requested databaseName for MSSQL). Read-only is enforced by default. Potentially dangerous only if SQL_READ_ONLY=false.",
    properties: {
      query: {
        type: "string",
        description: "SQL query string."
      },
      connectionName: {
        type: "string",
        description: "Optional named SQL connection (for example: dev, prod). Defaults to MSSQL_DEFAULT_CONNECTION when SQL_KIND=mssql."
      },
      databaseName: {
        type: "string",
        description: "Optional MSSQL database/catalog name override. When provided, query runs in that database using the selected connection credentials/server."
      }
    },
    required: ["query"],
    execute: async ({ query, connectionName, databaseName }) => ({
      readOnlyEnforced: env.SQL_READ_ONLY,
      result: await runQuery(query, { connectionName, databaseName })
    })
  }),
  defineTool({
    name: "list_tables",
    description: "List base tables in the configured SQL database (or an explicitly requested databaseName for MSSQL). Supports named SQL connection selection.",
    properties: {
      connectionName: {
        type: "string",
        description: "Optional named SQL connection (for example: dev, prod). Defaults to MSSQL_DEFAULT_CONNECTION when SQL_KIND=mssql."
      },
      databaseName: {
        type: "string",
        description: "Optional MSSQL database/catalog name override used for table discovery."
      }
    },
    execute: async ({ connectionName, databaseName }) => ({
      result: await listTables({ connectionName, databaseName })
    })
  }),
  defineTool({
    name: "list_databases",
    description: "List accessible databases/catalogs on the SQL server. Supports named SQL connection selection.",
    properties: {
      connectionName: {
        type: "string",
        description: "Optional named SQL connection (for example: dev, prod). Defaults to MSSQL_DEFAULT_CONNECTION when SQL_KIND=mssql."
      }
    },
    execute: async ({ connectionName }) => ({
      result: await listDatabases({ connectionName })
    })
  }),
  defineTool({
    name: "list_sql_connections",
    description: "List available SQL connection names and the default connection.",
    execute: async () => ({
      result: listConnections()
    })
  })
];
