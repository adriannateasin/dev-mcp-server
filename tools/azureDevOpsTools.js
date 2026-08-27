import {
  createPullRequestThread,
  getPullRequestDiff,
  getPullRequest,
  getPullRequestFile,
  listPullRequestChanges,
  listPullRequestCommentIds,
  listPullRequestThreads,
  replyToPullRequestComment,
  replyToPullRequestThread,
  summarizePullRequestForReview
} from "../connectors/azureDevOps.js";
import { env } from "../config/env.js";
import { defineTool } from "./helpers.js";

const prLocatorProperties = {
  pr_url: {
    type: "string",
    description: "Azure DevOps pull request URL. When provided, organization, project, repository, and pull request id are inferred from it."
  },
  organization_url: {
    type: "string",
    description: "Azure DevOps organization URL, e.g. https://dev.azure.com/adcomms. Defaults from environment when omitted."
  },
  project: {
    type: "string",
    description: "Azure DevOps project name. Defaults from environment when omitted."
  },
  repository: {
    type: "string",
    description: "Repository name or id. Defaults from environment when omitted."
  },
  pull_request_id: {
    type: "number",
    description: "Pull request id. Required when pr_url is not provided."
  }
};

function toPullRequestRef(args) {
  return {
    prUrl: args.pr_url,
    organizationUrl: args.organization_url,
    project: args.project,
    repository: args.repository,
    pullRequestId: args.pull_request_id
  };
}

export const azureDevOpsTools = [
  defineTool({
    name: "get_pull_request",
    description: "Get Azure DevOps pull request metadata by PR URL or explicit organization/project/repository/id.",
    properties: prLocatorProperties,
    execute: async (args) => await getPullRequest(toPullRequestRef(args))
  }),
  defineTool({
    name: "list_pull_request_changes",
    description: "List files changed in an Azure DevOps pull request using the latest iteration.",
    properties: {
      ...prLocatorProperties,
      top: {
        type: "number",
        description: "Maximum number of changed items to return.",
        default: env.AZURE_DEVOPS_DEFAULT_TOP
      },
      skip: {
        type: "number",
        description: "Number of changed items to skip.",
        default: 0
      }
    },
    execute: async (args) =>
      await listPullRequestChanges(toPullRequestRef(args), args.top ?? env.AZURE_DEVOPS_DEFAULT_TOP, args.skip ?? 0)
  }),
  defineTool({
    name: "get_pull_request_file",
    description: "Get file content from the source or target commit referenced by an Azure DevOps pull request.",
    properties: {
      ...prLocatorProperties,
      path: {
        type: "string",
        description: "Repository file path, e.g. /src/app.js."
      },
      version_type: {
        type: "string",
        description: 'Which side of the pull request to read: "source" or "target".',
        default: "source"
      }
    },
    required: ["path"],
    execute: async (args) => await getPullRequestFile(toPullRequestRef(args), args.path, args.version_type ?? "source")
  }),
  defineTool({
    name: "list_pull_request_threads",
    description: "List Azure DevOps review threads and comments for a pull request.",
    properties: prLocatorProperties,
    execute: async (args) => await listPullRequestThreads(toPullRequestRef(args))
  }),
  defineTool({
    name: "list_pull_request_comment_ids",
    description:
      "List Azure DevOps pull request thread IDs and comment IDs in a compact format for reply targeting.",
    properties: prLocatorProperties,
    execute: async (args) => await listPullRequestCommentIds(toPullRequestRef(args))
  }),
  defineTool({
    name: "get_pull_request_diff",
    description: "Get source and target file content for a single file in an Azure DevOps pull request.",
    properties: {
      ...prLocatorProperties,
      path: {
        type: "string",
        description: "Repository file path, e.g. /src/app.js."
      }
    },
    required: ["path"],
    execute: async (args) => await getPullRequestDiff(toPullRequestRef(args), args.path)
  }),
  defineTool({
    name: "summarize_pull_request_for_review",
    description: "Summarize an Azure DevOps pull request for code review, including changed files and existing review threads.",
    properties: {
      ...prLocatorProperties,
      max_files: {
        type: "number",
        description: "Maximum number of changed files to include in the summary.",
        default: env.AZURE_DEVOPS_REVIEW_SUMMARY_MAX_FILES
      }
    },
    execute: async (args) =>
      await summarizePullRequestForReview(toPullRequestRef(args), {
        maxFiles: args.max_files ?? env.AZURE_DEVOPS_REVIEW_SUMMARY_MAX_FILES
      })
  }),
  ...(env.AZURE_DEVOPS_ENABLE_WRITE_TOOLS
    ? [
        defineTool({
          name: "post_pull_request_comment",
          description:
            "Post a top-level Azure DevOps pull request comment, or an inline comment when file_path and line are provided.",
          properties: {
            ...prLocatorProperties,
            content: {
              type: "string",
              description: "Comment content to post on the pull request."
            },
            file_path: {
              type: "string",
              description: "Optional repository file path for an inline comment."
            },
            line: {
              type: "number",
              description: "1-based start line for an inline comment. Required when file_path is provided."
            },
            line_end: {
              type: "number",
              description: "Optional 1-based end line for an inline comment. Defaults to line."
            },
            side: {
              type: "string",
              description: 'Which side of the diff to anchor to: "right" or "left".',
              default: "right"
            }
          },
          required: ["content"],
          execute: async (args) =>
            await createPullRequestThread(toPullRequestRef(args), {
              content: args.content,
              filePath: args.file_path,
              line: args.line,
              lineEnd: args.line_end,
              side: args.side ?? "right"
            })
        }),
        defineTool({
          name: "create_pull_request_thread",
          description: "Create a general or file-anchored Azure DevOps pull request review thread.",
          properties: {
            ...prLocatorProperties,
            content: {
              type: "string",
              description: "Comment content for the new thread."
            },
            file_path: {
              type: "string",
              description: "Optional repository file path for an inline review thread."
            },
            line: {
              type: "number",
              description: "1-based start line for an inline review thread. Required when file_path is provided."
            },
            line_end: {
              type: "number",
              description: "Optional 1-based end line for an inline review thread. Defaults to line."
            },
            side: {
              type: "string",
              description: 'Which side of the diff to anchor to: "right" or "left".',
              default: "right"
            }
          },
          required: ["content"],
          execute: async (args) =>
            await createPullRequestThread(toPullRequestRef(args), {
              content: args.content,
              filePath: args.file_path,
              line: args.line,
              lineEnd: args.line_end,
              side: args.side ?? "right"
            })
        }),
        defineTool({
          name: "reply_to_pull_request_thread",
          description: "Reply to an existing Azure DevOps pull request review thread.",
          properties: {
            ...prLocatorProperties,
            thread_id: {
              type: "number",
              description: "Review thread id."
            },
            content: {
              type: "string",
              description: "Reply content."
            }
          },
          required: ["thread_id", "content"],
          execute: async (args) =>
            await replyToPullRequestThread(toPullRequestRef(args), args.thread_id, args.content)
        }),
        defineTool({
          name: "reply_to_pull_request_comment",
          description:
            "Reply to an existing Azure DevOps pull request comment by comment ID. The tool locates the containing thread automatically.",
          properties: {
            ...prLocatorProperties,
            comment_id: {
              type: "number",
              description: "Pull request comment id to reply to."
            },
            content: {
              type: "string",
              description: "Reply content."
            }
          },
          required: ["comment_id", "content"],
          execute: async (args) =>
            await replyToPullRequestComment(toPullRequestRef(args), args.comment_id, args.content)
        })
      ]
    : [])
];
