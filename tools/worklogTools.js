import { addWorklog, getWorklogDailySummary } from "../connectors/worklog.js";
import { env } from "../config/env.js";
import { defineTool } from "./helpers.js";

export const worklogTools = [
  defineTool({
    name: "get_worklog_daily_summary",
    description:
      "Summarize how much time you have logged per day (broken down per Jira ticket) over a date range, so you can balance your daily hours. Read-only. Uses the Jira or Tempo backend.",
    properties: {
      from: {
        type: "string",
        description: "Start date (YYYY-MM-DD). Defaults to WORKLOG_DEFAULT_LOOKBACK_DAYS before 'to'."
      },
      to: {
        type: "string",
        description: "End date (YYYY-MM-DD). Defaults to today."
      },
      backend: {
        type: "string",
        description: 'Worklog source: "jira" or "tempo". Defaults to WORKLOG_BACKEND.',
        enum: ["jira", "tempo"]
      }
    },
    required: [],
    execute: async ({ from, to, backend }) => await getWorklogDailySummary({ from, to, backend })
  }),
  ...(env.WORKLOG_ENABLE_WRITE_TOOLS
    ? [
        defineTool({
          name: "add_worklog",
          description:
            "Log time against a Jira ticket. Writes to Jira's native worklog or to Tempo. Enabled only when WORKLOG_ENABLE_WRITE_TOOLS=true.",
          properties: {
            issue_key: {
              type: "string",
              description: "Jira issue key to log time against, e.g. ABC-123."
            },
            time_spent: {
              type: "string",
              description:
                'Time to log. Accepts "2h", "90m", "1h30m", "1.5h", "1d" (1d = WORKLOG_HOURS_PER_DAY), or a bare number of hours.'
            },
            started: {
              type: "string",
              description:
                "When the work happened: a date (YYYY-MM-DD, uses WORKLOG_DEFAULT_START_TIME) or full ISO datetime. Defaults to now."
            },
            comment: {
              type: "string",
              description: "Optional worklog comment/description, e.g. the PR number or a short note."
            },
            backend: {
              type: "string",
              description: 'Where to write: "jira" or "tempo". Defaults to WORKLOG_BACKEND.',
              enum: ["jira", "tempo"]
            }
          },
          required: ["issue_key", "time_spent"],
          execute: async ({ issue_key: issueKey, time_spent: timeSpent, started, comment, backend }) =>
            await addWorklog({ issueKey, timeSpent, started, comment, backend })
        })
      ]
    : [])
];
