import { listTables, runQuery } from "../connectors/sql.js";
import { env } from "../config/env.js";
import { defineTool } from "./helpers.js";

export const sqlTools = [
  defineTool({
    name: "run_query",
    description:
      "Run a SQL query against the configured database. Read-only is enforced by default. Potentially dangerous only if SQL_READ_ONLY=false.",
    properties: {
      query: {
        type: "string",
        description: "SQL query string."
      }
    },
    required: ["query"],
    execute: async ({ query }) => ({
      readOnlyEnforced: env.SQL_READ_ONLY,
      result: await runQuery(query)
    })
  }),
  defineTool({
    name: "list_tables",
    description: "List base tables in the configured SQL database.",
    execute: async () => ({
      result: await listTables()
    })
  })
];
