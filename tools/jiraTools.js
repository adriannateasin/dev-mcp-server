import {
  addIssueComment,
  createIssue,
  getCreateMeta,
  getIssue,
  getTransitions,
  listFields,
  searchIssues,
  transitionIssue,
  updateIssue
} from "../connectors/jira.js";
import { env } from "../config/env.js";
import { defineTool } from "./helpers.js";

const RICH_TEXT_FORMAT_DESCRIPTION =
  'How to interpret the text: "markdown" (default) converts headings, bold, links, numbered/bulleted lists, code blocks and tables into Jira rich text; "text" sends it verbatim with no formatting; "adf" accepts a raw Atlassian Document Format document.';

const FIELDS_DESCRIPTION =
  "Any additional Jira fields, keyed by field id (customfield_10016) or field name (Story Points). Bare strings and numbers are wrapped to match the field's type — priority: \"High\", components: [\"API\"], duedate: \"2026-08-14\", Sprint: 1234, Story Points: 3 — while objects and arrays of objects are sent exactly as given. Call get_create_meta or list_fields to discover valid ids and allowed values.";

const richTextFormatProperty = (description) => ({
  type: "string",
  enum: ["markdown", "adf", "text"],
  description,
  default: "markdown"
});

const fieldsProperty = {
  type: "object",
  description: FIELDS_DESCRIPTION,
  additionalProperties: true
};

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
  defineTool({
    name: "get_transitions",
    description:
      "List the workflow transitions available from a Jira issue's current status, including the target status of each and any fields its screen requires. Use this before transition_issue.",
    properties: {
      issue_key: {
        type: "string",
        description: "Issue key, e.g. ABC-123."
      }
    },
    required: ["issue_key"],
    execute: async ({ issue_key: issueKey }) => await getTransitions(issueKey)
  }),
  defineTool({
    name: "list_fields",
    description:
      "List Jira fields with their ids, names and types, so custom field ids can be resolved at runtime instead of guessed. Filter with query to keep the response small.",
    properties: {
      query: {
        type: "string",
        description: 'Case-insensitive substring matched against field name and id, e.g. "sprint" or "story".'
      },
      type: {
        type: "string",
        enum: ["all", "custom", "system"],
        description: "Restrict results to custom fields, built-in system fields, or both.",
        default: "all"
      },
      max_results: {
        type: "number",
        description: "Maximum number of fields to return.",
        default: 100
      },
      refresh: {
        type: "boolean",
        description: "Bypass the cached field catalogue and re-read it from Jira.",
        default: false
      }
    },
    execute: async ({ query, type = "all", max_results: maxResults = 100, refresh = false }) =>
      await listFields({ query, type, maxResults, refresh })
  }),
  defineTool({
    name: "get_create_meta",
    description:
      "Get the fields a project accepts when creating an issue: which are required, each field's real id and type, and the allowed values for every select. Call without issue_type to list the project's issue types first. Use this instead of assuming customfield ids.",
    properties: {
      project_key: {
        type: "string",
        description: "Project key, e.g. ADC1."
      },
      issue_type: {
        type: "string",
        description: "Issue type name or id. Omit to list the issue types available in the project."
      },
      only_required: {
        type: "boolean",
        description: "Return only the fields Jira requires for this issue type.",
        default: false
      },
      max_allowed_values: {
        type: "number",
        description: "Maximum allowed values listed per field, to keep the response compact.",
        default: 20
      }
    },
    required: ["project_key"],
    execute: async ({
      project_key: projectKey,
      issue_type: issueType,
      only_required: onlyRequired = false,
      max_allowed_values: maxAllowedValues = 20
    }) => await getCreateMeta({ projectKey, issueType, onlyRequired, maxAllowedValues })
  }),
  ...(env.JIRA_ENABLE_WRITE_TOOLS
    ? [
        defineTool({
          name: "create_issue",
          description:
            "Create a Jira issue. Descriptions are markdown by default and are converted to Jira rich text. Any field not listed here — priority, sprint, story points, components, environment, due date — can be set through the fields argument.",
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
              description: "Issue description. Markdown by default; see description_format."
            },
            description_format: richTextFormatProperty(RICH_TEXT_FORMAT_DESCRIPTION),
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
              description: "Jira issue link type, e.g. Relates, Blocks, Duplicate.",
              default: "Relates"
            },
            link_direction: {
              type: "string",
              description:
                'Link direction: "outward" means the new issue points to the linked issue; "inward" reverses it.',
              default: "outward"
            },
            labels: {
              type: "array",
              description: "Optional Jira labels to apply.",
              items: {
                type: "string"
              }
            },
            fields: fieldsProperty
          },
          required: ["project_key", "summary"],
          execute: async ({
            project_key: projectKey,
            summary,
            description,
            description_format: descriptionFormat = "markdown",
            issue_type: issueType = "Task",
            assignee,
            parent_issue_key: parentIssueKey,
            linked_issue_key: linkedIssueKey,
            link_type: linkType = "Relates",
            link_direction: linkDirection = "outward",
            labels = [],
            fields
          }) =>
            await createIssue({
              projectKey,
              summary,
              description,
              descriptionFormat,
              issueType,
              assignee,
              parentIssueKey,
              linkedIssueKey,
              linkType,
              linkDirection,
              labels,
              fields
            })
        }),
        defineTool({
          name: "add_issue_comment",
          description: "Add a comment to a Jira issue. Markdown by default and converted to Jira rich text.",
          properties: {
            issue_key: {
              type: "string",
              description: "Issue key, e.g. ABC-123."
            },
            comment: {
              type: "string",
              description: "Comment body. Markdown by default; see comment_format."
            },
            comment_format: richTextFormatProperty(RICH_TEXT_FORMAT_DESCRIPTION)
          },
          required: ["issue_key", "comment"],
          execute: async ({ issue_key: issueKey, comment, comment_format: commentFormat = "markdown" }) =>
            await addIssueComment(issueKey, comment, commentFormat)
        }),
        defineTool({
          name: "update_issue",
          description:
            "Update a Jira issue. Summary, description, assignee, labels and parent have dedicated arguments; every other field is set through the fields argument.",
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
              description: "New issue description. Markdown by default; see description_format."
            },
            description_format: richTextFormatProperty(RICH_TEXT_FORMAT_DESCRIPTION),
            assignee: {
              type: "string",
              description:
                "New assignee display name, email, or Atlassian accountId. Pass an empty string to unassign the issue."
            },
            labels: {
              type: "array",
              description: "Replaces the issue's labels with this list.",
              items: {
                type: "string"
              }
            },
            parent_issue_key: {
              type: "string",
              description: "New parent issue key. Pass an empty string to detach the issue from its parent."
            },
            fields: fieldsProperty
          },
          required: ["issue_key"],
          execute: async ({
            issue_key: issueKey,
            summary,
            description,
            description_format: descriptionFormat = "markdown",
            assignee,
            labels,
            parent_issue_key: parentIssueKey,
            fields
          }) =>
            await updateIssue(issueKey, {
              summary,
              description,
              descriptionFormat,
              assignee,
              labels,
              parentIssueKey,
              fields
            })
        }),
        defineTool({
          name: "transition_issue",
          description:
            "Move a Jira issue through its workflow. Accepts a transition id, a transition name, or the name of the target status. Call get_transitions first if the available transitions are not known.",
          properties: {
            issue_key: {
              type: "string",
              description: "Issue key, e.g. ABC-123."
            },
            transition: {
              type: "string",
              description:
                'Transition id, transition name, or target status name, e.g. "In Progress", "Start work", or "31".'
            },
            comment: {
              type: "string",
              description: "Optional comment to add as part of the transition."
            },
            comment_format: richTextFormatProperty(RICH_TEXT_FORMAT_DESCRIPTION),
            fields: {
              type: "object",
              description:
                "Fields required by the transition screen, e.g. resolution: \"Done\". get_transitions reports which fields a transition requires.",
              additionalProperties: true
            }
          },
          required: ["issue_key", "transition"],
          execute: async ({
            issue_key: issueKey,
            transition,
            comment,
            comment_format: commentFormat = "markdown",
            fields
          }) => await transitionIssue(issueKey, { transition, comment, commentFormat, fields })
        })
      ]
    : [])
];
