import { addIssueComment, createIssue, getIssue, searchIssues, updateIssue } from "../connectors/jira.js";
import { env } from "../config/env.js";
import { defineTool } from "./helpers.js";

export const jiraTools = [
  defineTool({
    name: "get_issue",
    description: "Get a Jira issue by issue key.",
    properties: {
      issue_key: {
        type: "string",
        description: "Issue key, e.g. ABC-123."
      }
    },
    required: ["issue_key"],
    execute: async ({ issue_key: issueKey }) => await getIssue(issueKey)
  }),
  defineTool({
    name: "search_issues",
    description: "Search Jira issues by JQL.",
    properties: {
      jql: {
        type: "string",
        description: "Jira Query Language expression."
      },
      max_results: {
        type: "number",
        description: "Maximum number of issues to return.",
        default: env.JIRA_DEFAULT_MAX_RESULTS
      }
    },
    required: ["jql"],
    execute: async ({ jql, max_results: maxResults = env.JIRA_DEFAULT_MAX_RESULTS }) =>
      await searchIssues(jql, maxResults)
  }),
  ...(env.JIRA_ENABLE_WRITE_TOOLS
    ? [
        defineTool({
          name: "create_issue",
          description: "Create a Jira issue with optional description, assignee, labels, parent issue, and issue link.",
          properties: {
            project_key: {
              type: "string",
              description: "Project key, e.g. ADC1."
            },
            summary: {
              type: "string",
              description: "Issue summary."
            },
            description: {
              type: "string",
              description: "Plain-text issue description."
            },
            issue_type: {
              type: "string",
              description: "Issue type name or id, e.g. Task, Bug, Story.",
              default: "Task"
            },
            assignee: {
              type: "string",
              description: "Assignee display name, email, or Atlassian accountId."
            },
            parent_issue_key: {
              type: "string",
              description: "Parent issue key, required for sub-tasks."
            },
            linked_issue_key: {
              type: "string",
              description: "Optional issue key to link to the newly created issue."
            },
            link_type: {
              type: "string",
              description: 'Jira issue link type, e.g. Relates, Blocks, Duplicate.',
              default: "Relates"
            },
            link_direction: {
              type: "string",
              description: 'Link direction: "outward" means the new issue points to the linked issue; "inward" reverses it.',
              default: "outward"
            },
            labels: {
              type: "array",
              description: "Optional Jira labels to apply.",
              items: {
                type: "string"
              }
            }
          },
          required: ["project_key", "summary"],
          execute: async ({
            project_key: projectKey,
            summary,
            description,
            issue_type: issueType = "Task",
            assignee,
            parent_issue_key: parentIssueKey,
            linked_issue_key: linkedIssueKey,
            link_type: linkType = "Relates",
            link_direction: linkDirection = "outward",
            labels = []
          }) =>
            await createIssue({
              projectKey,
              summary,
              description,
              issueType,
              assignee,
              parentIssueKey,
              linkedIssueKey,
              linkType,
              linkDirection,
              labels
            })
        }),
        defineTool({
          name: "add_issue_comment",
          description: "Add a comment to a Jira issue.",
          properties: {
            issue_key: {
              type: "string",
              description: "Issue key, e.g. ABC-123."
            },
            comment: {
              type: "string",
              description: "Plain-text comment to add to the issue."
            }
          },
          required: ["issue_key", "comment"],
          execute: async ({ issue_key: issueKey, comment }) => await addIssueComment(issueKey, comment)
        }),
        defineTool({
          name: "update_issue",
          description: "Update editable Jira issue fields such as summary or description.",
          properties: {
            issue_key: {
              type: "string",
              description: "Issue key, e.g. ABC-123."
            },
            summary: {
              type: "string",
              description: "New issue summary."
            },
            description: {
              type: "string",
              description: "New plain-text issue description."
            }
          },
          required: ["issue_key"],
          execute: async ({ issue_key: issueKey, summary, description }) =>
            await updateIssue(issueKey, { summary, description })
        })
      ]
    : [])
];
