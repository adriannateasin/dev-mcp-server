import crypto from "node:crypto";
import { env } from "./env.js";

function toBuffer(value) {
  return Buffer.from(String(value ?? ""), "utf8");
}

export function isToolAuthenticationEnabled() {
  return env.MCP_AUTH_REQUIRED || Boolean(env.MCP_AUTH_TOKEN);
}

export function validateToolAuthenticationConfig() {
  if (env.MCP_AUTH_REQUIRED && !env.MCP_AUTH_TOKEN) {
    throw new Error("MCP_AUTH_REQUIRED is enabled but MCP_AUTH_TOKEN is not configured.");
  }
}

export function assertToolAuthentication(authToken) {
  if (!isToolAuthenticationEnabled()) {
    return;
  }

  if (!authToken) {
    throw new Error("Authentication failed: auth_token is required.");
  }

  const expected = toBuffer(env.MCP_AUTH_TOKEN);
  const provided = toBuffer(authToken);

  if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
    throw new Error("Authentication failed: invalid auth_token.");
  }
}