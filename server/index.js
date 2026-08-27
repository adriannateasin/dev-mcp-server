import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError
} from "@modelcontextprotocol/sdk/types.js";
import { assertToolAuthentication, validateToolAuthenticationConfig } from "../config/auth.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { tools } from "../tools/index.js";

const toolMap = new Map(tools.map((tool) => [tool.name, tool]));

const WINDOWS_ABSOLUTE_PATH = /\b[a-zA-Z]:\\[^\s:"'`<>|]+(?:\\[^\s:"'`<>|]+)*/g;
const UNIX_ABSOLUTE_PATH = /(?<![A-Za-z0-9._-])\/(?:[^\s"'`<>|]+\/)*[^\s"'`<>|]+/g;
const STACK_LINE = /^\s*at\s+.+$/gm;

function maskSensitive(input) {
  if (!input || typeof input !== "object") {
    return input;
  }
  const output = {};
  for (const [key, value] of Object.entries(input)) {
    if (/token|password|secret|authorization|auth/i.test(key)) {
      output[key] = "***redacted***";
      continue;
    }
    output[key] = value;
  }
  return output;
}

function sanitizeErrorText(text) {
  if (typeof text !== "string") {
    return "Unknown error.";
  }

  const sanitized = text
    .replace(/\r\n/g, "\n")
    .replace(STACK_LINE, "")
    .replace(WINDOWS_ABSOLUTE_PATH, "[path redacted]")
    .replace(UNIX_ABSOLUTE_PATH, (match) => (match.startsWith("//") ? match : "[path redacted]"))
    .replace(/\s+/g, " ")
    .trim();

  if (!sanitized || sanitized === "[path redacted]") {
    return "Internal server error.";
  }

  return sanitized;
}

function isGenericServerFailure(message) {
  return [
    "internal server error.",
    "request failed with status code 500",
    "request failed with status code 502",
    "request failed with status code 503",
    "request failed with status code 504"
  ].includes(String(message).toLowerCase());
}

function pickErrorMessageFromPayload(payload) {
  if (!payload) {
    return undefined;
  }

  if (typeof payload === "string") {
    return payload;
  }

  if (Array.isArray(payload)) {
    return payload.map((item) => pickErrorMessageFromPayload(item)).find(Boolean);
  }

  if (typeof payload === "object") {
    for (const key of ["message", "error", "detail", "title", "description"]) {
      const candidate = pickErrorMessageFromPayload(payload[key]);
      if (candidate) {
        return candidate;
      }
    }
  }

  return undefined;
}

function pickValidationErrorsFromPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return undefined;
  }

  const messages = [];

  if (Array.isArray(payload.errorMessages)) {
    messages.push(
      ...payload.errorMessages.map((message) => String(message ?? "").trim()).filter(Boolean)
    );
  }

  if (payload.errors && typeof payload.errors === "object" && !Array.isArray(payload.errors)) {
    messages.push(
      ...Object.entries(payload.errors)
        .map(([key, value]) => {
          const normalizedValue = String(value ?? "").trim();
          return normalizedValue ? `${key}: ${normalizedValue}` : undefined;
        })
        .filter(Boolean)
    );
  }

  return messages.length > 0 ? messages.join("; ") : undefined;
}

function stringifyErrorPayload(payload) {
  if (payload === undefined || payload === null) {
    return undefined;
  }

  if (typeof payload === "string") {
    return truncateString(sanitizeErrorText(payload));
  }

  try {
    return truncateString(sanitizeErrorText(JSON.stringify(payload)));
  } catch {
    return undefined;
  }
}

function normalizeError(error) {
  const responseStatus = error?.response?.status;
  const responseStatusText = error?.response?.statusText;
  const payloadValidationMessage = pickValidationErrorsFromPayload(error?.response?.data);
  const payloadMessage = payloadValidationMessage ?? pickErrorMessageFromPayload(error?.response?.data);
  const payloadDetails = stringifyErrorPayload(error?.response?.data);
  const rawMessage = payloadMessage ?? error?.message ?? String(error ?? "Unknown error.");
  const sanitizedMessage = sanitizeErrorText(rawMessage);

  if (!responseStatus) {
    return {
      message: sanitizedMessage,
      status: undefined,
      statusText: undefined
    };
  }

  const statusPrefix = responseStatusText
    ? `Upstream service returned HTTP ${responseStatus} ${responseStatusText}.`
    : `Upstream service returned HTTP ${responseStatus}.`;

  if (responseStatus >= 500 || isGenericServerFailure(sanitizedMessage)) {
    return {
      message: statusPrefix,
      status: responseStatus,
      statusText: responseStatusText
    };
  }

  const messageParts = [statusPrefix];
  if (sanitizedMessage !== "Internal server error.") {
    messageParts.push(sanitizedMessage);
  }

  if (payloadDetails && payloadDetails !== sanitizedMessage) {
    messageParts.push(`Response body: ${payloadDetails}`);
  }

  return {
    message: messageParts.join(" "),
    status: responseStatus,
    statusText: responseStatusText
  };
}

function truncateString(value, maxLength = env.MCP_MAX_TOOL_STRING_LENGTH) {
  if (typeof value !== "string" || value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength)}... [truncated ${value.length - maxLength} chars]`;
}

function compactToolData(value, seen = new WeakSet()) {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return truncateString(value);
  }

  if (typeof value !== "object") {
    return value;
  }

  if (seen.has(value)) {
    return "[circular]";
  }

  seen.add(value);

  if (Array.isArray(value)) {
    const maxItems = Math.max(env.MCP_MAX_TOOL_ARRAY_ITEMS, 1);
    const items = value.slice(0, maxItems).map((item) => compactToolData(item, seen));

    if (value.length > maxItems) {
      items.push({
        _truncated: true,
        omittedItems: value.length - maxItems
      });
    }

    seen.delete(value);
    return items;
  }

  const output = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    output[key] = compactToolData(nestedValue, seen);
  }
  seen.delete(value);
  return output;
}

function enforceMaxResponseLength(text) {
  const maxChars = Math.max(env.MCP_MAX_TOOL_RESPONSE_CHARS, 200);
  if (text.length <= maxChars) {
    return text;
  }

  const overflow = text.length - maxChars;
  return JSON.stringify({
    truncated: true,
    message: `Response exceeded ${maxChars} characters and was compacted for MCP/Codex usage.`,
    preview: text.slice(0, maxChars),
    omittedChars: overflow
  });
}

function toTextPayload(data) {
  const payload = env.MCP_COMPACT_TOOL_RESPONSES ? compactToolData(data) : data;
  const text = JSON.stringify(payload, null, env.MCP_COMPACT_TOOL_RESPONSES ? 0 : 2);

  return {
    content: [
      {
        type: "text",
        text: enforceMaxResponseLength(text)
      }
    ]
  };
}

async function main() {
  validateToolAuthenticationConfig();

  const server = new Server(
    {
      name: "orchestrator-external-mcp-server",
      version: "0.1.0"
    },
    {
      capabilities: {
        tools: {}
      }
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema
    }))
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const args = request.params.arguments ?? {};
    const tool = toolMap.get(toolName);

    if (!tool) {
      throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`);
    }

    try {
      assertToolAuthentication(args.auth_token);
    } catch (error) {
      const normalizedError = normalizeError(error);
      logger.error("tool_auth_failed", {
        tool: toolName,
        message: normalizedError.message,
        args: maskSensitive(args)
      });
      throw new McpError(ErrorCode.InvalidParams, normalizedError.message);
    }

    logger.info("tool_call", {
      tool: toolName,
      args: maskSensitive(args)
    });

    try {
      const result = await tool.execute(args);
      return toTextPayload(result);
    } catch (error) {
      const normalizedError = normalizeError(error);
      logger.error("tool_error", {
        tool: toolName,
        message: normalizedError.message,
        status: normalizedError.status,
        statusText: normalizedError.statusText
      });
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Tool ${toolName} failed: ${normalizedError.message}`
          }
        ]
      };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info("mcp_server_started", {
    toolCount: tools.length
  });
}

process.on("unhandledRejection", (reason) => {
  const normalizedError = normalizeError(reason);
  logger.error("unhandled_rejection", { reason: normalizedError.message });
});

process.on("uncaughtException", (error) => {
  const normalizedError = normalizeError(error);
  logger.error("uncaught_exception", { message: normalizedError.message, stack: sanitizeErrorText(error?.stack ?? "") });
});

main().catch((error) => {
  const normalizedError = normalizeError(error);
  logger.error("startup_failed", { message: normalizedError.message, stack: sanitizeErrorText(error?.stack ?? "") });
  process.exit(1);
});
