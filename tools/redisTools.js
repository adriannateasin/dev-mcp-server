import { getKey, scanKeys } from "../connectors/redis.js";
import { defineTool } from "./helpers.js";

export const redisTools = [
  defineTool({
    name: "get_key",
    description: "Get value of a Redis key.",
    properties: {
      key: {
        type: "string",
        description: "Redis key."
      }
    },
    required: ["key"],
    execute: async ({ key }) => await getKey(key)
  }),
  defineTool({
    name: "scan_keys",
    description: "Scan Redis keys by pattern.",
    properties: {
      pattern: {
        type: "string",
        description: "Pattern, e.g. user:*",
        default: "*"
      }
    },
    execute: async ({ pattern = "*" }) => await scanKeys(pattern)
  })
];
