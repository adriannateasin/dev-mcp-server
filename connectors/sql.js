import pg from "pg";
import mssql from "mssql";
import { env } from "../config/env.js";

const { Pool } = pg;

let pgPool;
let mssqlPool;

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
    if (!env.MSSQL_SERVER || !env.MSSQL_DATABASE || !env.MSSQL_USER || !env.MSSQL_PASSWORD) {
      throw new Error("MSSQL_SERVER, MSSQL_DATABASE, MSSQL_USER, MSSQL_PASSWORD are required when SQL_KIND=mssql.");
    }
  }
}

async function getPgPool() {
  if (!pgPool) {
    pgPool = new Pool({ connectionString: env.POSTGRES_URL });
  }
  return pgPool;
}

async function getMssqlPool() {
  if (!mssqlPool) {
    mssqlPool = await mssql.connect({
      server: env.MSSQL_SERVER,
      port: env.MSSQL_PORT,
      database: env.MSSQL_DATABASE,
      user: env.MSSQL_USER,
      password: env.MSSQL_PASSWORD,
      options: {
        encrypt: env.MSSQL_ENCRYPT,
        trustServerCertificate: env.MSSQL_TRUST_SERVER_CERT
      }
    });
  }
  return mssqlPool;
}

export async function runQuery(query) {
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

  const pool = await getMssqlPool();
  const result = await pool.request().query(query);
  return {
    kind,
    rowCount: result.recordset?.length ?? 0,
    columns: result.recordset?.[0] ? Object.keys(result.recordset[0]) : [],
    rows: result.recordset ?? []
  };
}

export async function listTables() {
  const kind = getKind();
  ensureConfigured(kind);

  if (kind === "postgres") {
    return runQuery(`
      SELECT table_schema, table_name
      FROM information_schema.tables
      WHERE table_type = 'BASE TABLE'
        AND table_schema NOT IN ('pg_catalog', 'information_schema')
      ORDER BY table_schema, table_name
    `);
  }

  return runQuery(`
    SELECT TABLE_SCHEMA AS table_schema, TABLE_NAME AS table_name
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_TYPE = 'BASE TABLE'
    ORDER BY TABLE_SCHEMA, TABLE_NAME
  `);
}

export async function healthCheck() {
  const kind = getKind();
  ensureConfigured(kind);

  const started = Date.now();
  await runQuery("SELECT 1 AS ok");
  return {
    status: "ok",
    kind,
    latencyMs: Date.now() - started
  };
}
