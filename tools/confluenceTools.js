import { getPage, searchPages, updatePage } from "../connectors/confluence.js";
import { env } from "../config/env.js";
import { defineTool } from "./helpers.js";

export const confluenceTools = [
  defineTool({
    name: "search_pages",
    description: "Search Confluence pages by text query.",
    properties: {
      query: {
        type: "string",
        description: "Search text."
      },
      limit: {
        type: "number",
        description: "Maximum number of pages to return.",
        default: env.CONFLUENCE_DEFAULT_LIMIT
      }
    },
    required: ["query"],
    execute: async ({ query, limit = env.CONFLUENCE_DEFAULT_LIMIT }) => await searchPages(query, limit)
  }),
  defineTool({
    name: "get_page",
    description: "Get a Confluence page by page ID.",
    properties: {
      page_id: {
        type: "string",
        description: "Confluence page ID."
      }
    },
    required: ["page_id"],
    execute: async ({ page_id: pageId }) => await getPage(pageId)
  }),
  ...(env.CONFLUENCE_ENABLE_WRITE_TOOLS
    ? [
        defineTool({
          name: "update_page",
          description: "Update a Confluence page title and/or body content.",
          properties: {
            page_id: {
              type: "string",
              description: "Confluence page ID."
            },
            title: {
              type: "string",
              description: "New page title. Optional if only updating content."
            },
            content: {
              type: "string",
              description: "New plain-text page content. Optional if only updating title."
            }
          },
          required: ["page_id"],
          execute: async ({ page_id: pageId, title, content }) => await updatePage(pageId, { title, content })
        })
      ]
    : [])
];
