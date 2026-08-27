#!/usr/bin/env node
/**
 * Pull a month of logged time out of Tempo and write it as JSON for
 * build_timesheet_xlsx.py.
 *
 * Reads JIRA_* / TEMPO_* credentials from the mcp-server .env (same variables the
 * worklog connector uses), so there is nothing extra to configure.
 *
 * Usage:
 *   node fetch_tempo_worklogs.mjs 2026-08-01 2026-08-31 aug2026.json
 *   ENV_FILE=../../.env node fetch_tempo_worklogs.mjs 2026-08-01 2026-08-31 out.json
 *
 * Output: [{ date, hours, key, summary, description }, ...] sorted by date+key.
 *
 * NOTE: time for this account lives ONLY in Tempo — Jira's native worklog API
 * returns nothing. If this script 401s, the TEMPO_API_TOKEN has expired; rotate it
 * in Tempo (Settings -> API integration) rather than falling back to Jira worklogs.
 * See docs/sinapsi-timesheet-import.md for the manual read-from-the-UI fallback.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const envPath = process.env.ENV_FILE ?? path.resolve(here, "../../../.env");

function loadEnv(file) {
  if (!fs.existsSync(file)) {
    throw new Error(`env file not found: ${file} (set ENV_FILE to override)`);
  }
  const env = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return env;
}

const env = loadEnv(envPath);
const JIRA = (env.JIRA_BASE_URL ?? "").replace(/\/+$/, "");
const TEMPO = (env.TEMPO_BASE_URL ?? "https://api.tempo.io/4").replace(/\/+$/, "");
if (!JIRA) throw new Error("JIRA_BASE_URL is required");
if (!env.TEMPO_API_TOKEN) throw new Error("TEMPO_API_TOKEN is required");

const jiraAuth =
  "Basic " + Buffer.from(`${env.JIRA_EMAIL}:${env.JIRA_API_TOKEN}`).toString("base64");

async function jira(p) {
  const r = await fetch(`${JIRA}${p}`, {
    headers: { Authorization: jiraAuth, Accept: "application/json" }
  });
  if (!r.ok) throw new Error(`Jira ${p} -> ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

async function tempo(p) {
  const r = await fetch(`${TEMPO}${p}`, {
    headers: { Authorization: `Bearer ${env.TEMPO_API_TOKEN}`, Accept: "application/json" }
  });
  if (r.status === 401) {
    throw new Error(
      `Tempo returned 401 for ${p}. The TEMPO_API_TOKEN in ${envPath} is expired or ` +
        `lacks scope — rotate it in Tempo before retrying.`
    );
  }
  if (!r.ok) throw new Error(`Tempo ${p} -> ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

const [from, to, outPath] = process.argv.slice(2);
if (!from || !to || !outPath) {
  throw new Error("usage: node fetch_tempo_worklogs.mjs <from YYYY-MM-DD> <to> <out.json>");
}

const me = await jira("/rest/api/3/myself");
console.error(`user: ${me.displayName} <${me.emailAddress}>`);

const worklogs = [];
let offset = 0;
for (let page = 0; page < 20; page += 1) {
  const data = await tempo(
    `/worklogs/user/${encodeURIComponent(me.accountId)}?from=${from}&to=${to}&limit=1000&offset=${offset}`
  );
  const results = data.results ?? [];
  worklogs.push(...results);
  if (results.length < 1000 || !data.metadata?.next) break;
  offset += 1000;
}
console.error(`tempo worklogs: ${worklogs.length}`);

const issueCache = new Map();
async function issueInfo(id) {
  if (!id) return { key: null, summary: null };
  if (!issueCache.has(id)) {
    const d = await jira(`/rest/api/3/issue/${id}?fields=summary`);
    issueCache.set(id, { key: d.key, summary: d.fields?.summary ?? null });
  }
  return issueCache.get(id);
}

const out = [];
for (const w of worklogs) {
  const info = await issueInfo(w.issue?.id ?? w.issue?.issueId);
  out.push({
    date: w.startDate,
    hours: Number(w.timeSpentSeconds ?? 0) / 3600,
    key: info.key,
    summary: info.summary,
    description: (w.description ?? "").trim()
  });
}
out.sort((a, b) => (a.date + a.key).localeCompare(b.date + b.key));

fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
const total = out.reduce((s, e) => s + e.hours, 0);
console.error(`wrote ${out.length} lines, ${total}h -> ${outPath}`);
