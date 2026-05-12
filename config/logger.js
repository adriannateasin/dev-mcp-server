import { env } from "./env.js";

const levels = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

const currentLevel = levels[env.MCP_LOG_LEVEL] ?? levels.info;

const WINDOWS_ABSOLUTE_PATH = /\b[a-zA-Z]:\\[^\s:"'`<>|]+(?:\\[^\s:"'`<>|]+)*/g;
const UNIX_ABSOLUTE_PATH = /(?<![A-Za-z0-9._-])\/(?:[^\s"'`<>|]+\/)*[^\s"'`<>|]+/g;

function sanitizeLogValue(value, seen = new WeakSet()) {
  if (typeof value === "string") {
    return value
      .replace(WINDOWS_ABSOLUTE_PATH, "[path redacted]")
      .replace(UNIX_ABSOLUTE_PATH, (match) => (match.startsWith("//") ? match : "[path redacted]"));
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  if (seen.has(value)) {
    return "[circular]";
  }

  seen.add(value);

  if (Array.isArray(value)) {
    const sanitizedItems = value.map((item) => sanitizeLogValue(item, seen));
    seen.delete(value);
    return sanitizedItems;
  }

  const sanitizedObject = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    sanitizedObject[key] = sanitizeLogValue(nestedValue, seen);
  }

  seen.delete(value);
  return sanitizedObject;
}

function shouldLog(level) {
  const target = levels[level] ?? levels.info;
  return target >= currentLevel;
}

function write(level, message, meta = undefined) {
  if (!shouldLog(level)) {
    return;
  }
  const entry = {
    ts: new Date().toISOString(),
    level,
    message: sanitizeLogValue(message)
  };
  if (meta !== undefined) {
    entry.meta = sanitizeLogValue(meta);
  }
  process.stderr.write(`${JSON.stringify(entry)}\n`);
}

export const logger = {
  debug: (message, meta) => write("debug", message, meta),
  info: (message, meta) => write("info", message, meta),
  warn: (message, meta) => write("warn", message, meta),
  error: (message, meta) => write("error", message, meta)
};
