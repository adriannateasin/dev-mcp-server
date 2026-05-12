import { createClient } from "redis";
import { env } from "../config/env.js";

let client;

function ensureConfigured() {
  if (!env.REDIS_URL) {
    throw new Error("REDIS_URL is required.");
  }
}

async function getClient() {
  ensureConfigured();
  if (!client) {
    client = createClient({ url: env.REDIS_URL });
  }
  if (!client.isOpen) {
    await client.connect();
  }
  return client;
}

export async function getKey(key) {
  if (!key) {
    throw new Error("key is required.");
  }
  const c = await getClient();
  const value = await c.get(key);
  return { key, value };
}

export async function scanKeys(pattern = "*", max = 200) {
  const c = await getClient();
  let cursor = "0";
  const keys = [];

  do {
    const result = await c.scan(cursor, { MATCH: pattern, COUNT: 100 });
    cursor = result.cursor;
    keys.push(...result.keys);
  } while (cursor !== "0" && keys.length < max);

  return {
    pattern,
    count: keys.length,
    keys: keys.slice(0, max)
  };
}

export async function healthCheck() {
  const c = await getClient();
  const started = Date.now();
  const pong = await c.ping();
  return {
    status: pong === "PONG" ? "ok" : "degraded",
    latencyMs: Date.now() - started
  };
}
