import * as sql from "../connectors/sql.js";
import * as kubernetes from "../connectors/kubernetes.js";
import * as redis from "../connectors/redis.js";
import * as rabbitmq from "../connectors/rabbitmq.js";
import * as serviceBus from "../connectors/serviceBus.js";
import * as azureStorage from "../connectors/azureStorage.js";
import * as jira from "../connectors/jira.js";
import * as confluence from "../connectors/confluence.js";
import { defineTool } from "./helpers.js";

const healthChecks = {
  sql: sql.healthCheck,
  kubernetes: kubernetes.healthCheck,
  redis: redis.healthCheck,
  rabbitmq: rabbitmq.healthCheck,
  serviceBus: serviceBus.healthCheck,
  azureStorage: azureStorage.healthCheck,
  jira: jira.healthCheck,
  confluence: confluence.healthCheck
};

async function safeCheck(fn) {
  try {
    const details = await fn();
    return { status: "ok", details };
  } catch (error) {
    return {
      status: "error",
      error: error.message
    };
  }
}

export const healthTools = [
  defineTool({
    name: "health_check",
    description: "Check server and connector health.",
    execute: async () => ({
      service: "orchestrator-external-mcp-server",
      timestamp: new Date().toISOString(),
      checks: Object.fromEntries(
        await Promise.all(Object.entries(healthChecks).map(async ([name, check]) => [name, await safeCheck(check)]))
      )
      })
  })
];
