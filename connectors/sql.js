import pg from "pg";
import mssql from "mssql";
import { env } from "../config/env.js";

const { Pool } = pg;

let pgPool;
const mssqlPools = new Map();

function normalizeDatabaseName(databaseName) {
  if (databaseName === undefined || databaseName === null) {
    return undefined;
  }

  const normalized = String(databaseName).trim();
  if (!normalized) {
    throw new Error("databaseName must be a non-empty string when provided.");
  }

  return normalized;
}

function getKind() {
  if (env.SQL_KIND !== "postgres" && env.SQL_KIND !== "mssql") {
    throw new Error(`Unsupported SQL_KIND: ${env.SQL_KIND}. Use "postgres" or "mssql".`);
  }
  return env.SQL_KIND;
}

function stripSqlComments(sql) {
  return sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
}

function isReadOnlyQuery(query) {
  const cleaned = stripSqlComments(query);
  if (!cleaned) {
    return false;
  }

  const statement = cleaned.toLowerCase();
  const firstToken = statement.split(/\s+/)[0];
  const allowedStart = new Set(["select", "with", "show", "describe", "desc", "explain", "pragma"]);
  if (!allowedStart.has(firstToken)) {
    return false;
  }

  const forbidden = /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|merge|replace|upsert|exec|execute|call)\b/i;
  if (forbidden.test(statement)) {
    return false;
  }

  const semicolons = statement.match(/;/g)?.length ?? 0;
  if (semicolons > 1) {
    return false;
  }
  if (semicolons === 1 && !statement.endsWith(";")) {
    return false;
  }

  return true;
}

function ensureConfigured(kind) {
  if (kind === "postgres" && !env.POSTGRES_URL) {
    throw new Error("POSTGRES_URL is required when SQL_KIND=postgres.");
  }
  if (kind === "mssql") {
    const { connections } = resolveMssqlConnections();
    if (connections.size === 0) {
      throw new Error(
        "At least one MSSQL connection is required when SQL_KIND=mssql. Configure MSSQL_SERVER/MSSQL_DATABASE/MSSQL_USER/MSSQL_PASSWORD or MSSQL_CONNECTIONS_JSON."
      );
    }
  }
}

function asBool(value, fallback) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return [true, "1", "true", "yes", "on"].includes(typeof value === "string" ? value.toLowerCase() : value);
}

function asInt(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeMssqlServer(server, fallbackPort) {
  if (typeof server !== "string" || !server.trim()) {
    return { server, port: fallbackPort };
  }

  let value = server.trim();
  if (value.toLowerCase().startsWith("tcp:")) {
    value = value.slice(4);
  }

  const commaIndex = value.lastIndexOf(",");
  if (commaIndex > -1) {
    const host = value.slice(0, commaIndex).trim();
    const port = asInt(value.slice(commaIndex + 1).trim(), fallbackPort);
    return { server: host, port };
  }

  return { server: value, port: fallbackPort };
}

function normalizeMssqlConnectionConfig(name, config) {
  const raw = config && typeof config === "object" && !Array.isArray(config) ? config : {};
  const normalized = {
    server: raw.server,
    port: asInt(raw.port, env.MSSQL_PORT),
    database: raw.database,
    user: raw.user,
    password: raw.password,
    options: {
      encrypt: asBool(raw.encrypt, env.MSSQL_ENCRYPT),
      trustServerCertificate: asBool(raw.trustServerCertificate, env.MSSQL_TRUST_SERVER_CERT)
    }
  };

  const normalizedServer = normalizeMssqlServer(normalized.server, normalized.port);
  normalized.server = normalizedServer.server;
  normalized.port = normalizedServer.port;

  if (!normalized.server || !normalized.database || !normalized.user || !normalized.password) {
    throw new Error(
      `Invalid MSSQL connection \"${name}\". Required fields: server, database, user, password.`
    );
  }

  return normalized;
}

function resolveMssqlConnections() {
  const connections = new Map();
  const defaultConnectionName = (env.MSSQL_DEFAULT_CONNECTION ?? "default").trim() || "default";

  if (env.MSSQL_SERVER || env.MSSQL_DATABASE || env.MSSQL_USER || env.MSSQL_PASSWORD) {
    connections.set(
      defaultConnectionName,
      normalizeMssqlConnectionConfig(defaultConnectionName, {
        server: env.MSSQL_SERVER,
        port: env.MSSQL_PORT,
        database: env.MSSQL_DATABASE,
        user: env.MSSQL_USER,
        password: env.MSSQL_PASSWORD,
        encrypt: env.MSSQL_ENCRYPT,
        trustServerCertificate: env.MSSQL_TRUST_SERVER_CERT
      })
    );
  }

  for (const [name, config] of Object.entries(env.MSSQL_CONNECTIONS ?? {})) {
    connections.set(name, normalizeMssqlConnectionConfig(name, config));
  }

  return {
    defaultConnectionName,
    connections
  };
}

function getSelectedMssqlConnection(connectionName) {
  const { connections, defaultConnectionName } = resolveMssqlConnections();
  const selectedName = (connectionName ?? defaultConnectionName).trim();

  if (!connections.has(selectedName)) {
    const available = [...connections.keys()].sort();
    throw new Error(
      `Unknown MSSQL connection \"${selectedName}\". Available connections: ${available.join(", ") || "none"}.`
    );
  }

  return {
    name: selectedName,
    config: connections.get(selectedName)
  };
}

async function getPgPool() {
  if (!pgPool) {
    pgPool = new Pool({ connectionString: env.POSTGRES_URL });
  }
  return pgPool;
}

async function getMssqlPool(connectionName, databaseName) {
  const selected = getSelectedMssqlConnection(connectionName);
  const selectedDatabase = normalizeDatabaseName(databaseName) ?? selected.config.database;
  const poolKey = `${selected.name}::${selectedDatabase}`;

  if (!mssqlPools.has(poolKey)) {
    const poolConfig = {
      ...selected.config,
      database: selectedDatabase
    };
    const pool = new mssql.ConnectionPool(poolConfig);
    await pool.connect();
    mssqlPools.set(poolKey, pool);
  }

  return {
    name: selected.name,
    database: selectedDatabase,
    pool: mssqlPools.get(poolKey)
  };
}

export async function runQuery(query, options = {}) {
  const kind = getKind();
  ensureConfigured(kind);

  if (typeof query !== "string" || !query.trim()) {
    throw new Error("query must be a non-empty string.");
  }

  if (env.SQL_READ_ONLY && !isReadOnlyQuery(query)) {
    throw new Error("Blocked non-read-only query. Set SQL_READ_ONLY=false only if you explicitly need write operations.");
  }

  if (kind === "postgres") {
    const pool = await getPgPool();
    const result = await pool.query(query);
    return {
      kind,
      rowCount: result.rowCount ?? result.rows.length,
      columns: result.fields?.map((field) => field.name) ?? [],
      rows: result.rows
    };
  }

  const { name, database, pool } = await getMssqlPool(options.connectionName, options.databaseName);
  const result = await pool.request().query(query);
  return {
    kind,
    connectionName: name,
    database,
    rowCount: result.recordset?.length ?? 0,
    columns: result.recordset?.[0] ? Object.keys(result.recordset[0]) : [],
    rows: result.recordset ?? []
  };
}

export async function listTables(options = {}) {
  const kind = getKind();
  ensureConfigured(kind);

  if (kind === "postgres") {
    return runQuery(`
      SELECT table_schema, table_name
      FROM information_schema.tables
      WHERE table_type = 'BASE TABLE'
        AND table_schema NOT IN ('pg_catalog', 'information_schema')
      ORDER BY table_schema, table_name
    `, options);
  }

  return runQuery(`
    SELECT TABLE_SCHEMA AS table_schema, TABLE_NAME AS table_name
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_TYPE = 'BASE TABLE'
    ORDER BY TABLE_SCHEMA, TABLE_NAME
  `, options);
}

export async function listDatabases(options = {}) {
  const kind = getKind();
  ensureConfigured(kind);

  if (kind === "postgres") {
    return runQuery(`
      SELECT datname AS database_name
      FROM pg_database
      WHERE datallowconn = true
        AND has_database_privilege(datname, 'CONNECT')
      ORDER BY datname
    `, options);
  }

  return runQuery(`
    SELECT name AS database_name
    FROM sys.databases
    WHERE state_desc = 'ONLINE'
      AND HAS_DBACCESS(name) = 1
    ORDER BY name
  `, options);
}

export function listConnections() {
  const kind = getKind();

  if (kind === "postgres") {
    return {
      kind,
      defaultConnection: "default",
      connections: ["default"]
    };
  }

  const { defaultConnectionName, connections } = resolveMssqlConnections();
  return {
    kind,
    defaultConnection: defaultConnectionName,
    connections: [...connections.keys()].sort()
  };
}

export async function healthCheck(options = {}) {
  const kind = getKind();
  ensureConfigured(kind);

  const started = Date.now();
  const result = await runQuery("SELECT 1 AS ok", options);
  return {
    status: "ok",
    kind,
    ...(result.connectionName ? { connectionName: result.connectionName } : {}),
    ...(result.database ? { database: result.database } : {}),
    latencyMs: Date.now() - started
  };
}
