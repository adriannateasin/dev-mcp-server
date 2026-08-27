import { azureStorageTools } from "./azureStorageTools.js";
import { azureDevOpsTools } from "./azureDevOpsTools.js";
import { isToolAuthenticationEnabled } from "../config/auth.js";
import { confluenceTools } from "./confluenceTools.js";
import { healthTools } from "./healthTool.js";
import { jiraTools } from "./jiraTools.js";
import { kubernetesTools } from "./kubernetesTools.js";
import { rabbitmqTools } from "./rabbitmqTools.js";
import { redisTools } from "./redisTools.js";
import { serviceBusTools } from "./serviceBusTools.js";
import { sqlTools } from "./sqlTools.js";
import { worklogTools } from "./worklogTools.js";

function withToolAuthentication(tool) {
  return {
    ...tool,
    description: isToolAuthenticationEnabled()
      ? `${tool.description} Requires auth_token when MCP authentication is enabled.`
      : tool.description,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...(tool.inputSchema?.properties ?? {}),
        auth_token: {
          type: "string",
          description: "Shared secret token for authenticating MCP tool calls. Required when MCP_AUTH_TOKEN is configured."
        }
      },
      additionalProperties: false
    }
  };
}

export const tools = [
  ...sqlTools,
  ...kubernetesTools,
  ...redisTools,
  ...rabbitmqTools,
  ...serviceBusTools,
  ...azureStorageTools,
  ...azureDevOpsTools,
  ...jiraTools,
  ...worklogTools,
  ...confluenceTools,
  ...healthTools
].map(withToolAuthentication);
