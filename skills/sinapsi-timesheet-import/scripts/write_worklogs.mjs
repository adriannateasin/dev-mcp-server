#!/usr/bin/env node
/**
 * Write worklogs so they show up in Tempo -- through the JIRA API, which keeps working
 * when TEMPO_API_TOKEN has expired. Tempo picks up a Jira worklog within seconds
 * (verified Sep 2026).
 *
 * Dry run by default: prints what it would write. Pass --apply to write.
 *
 * Usage:
 *   node write_worklogs.mjs plan.json            # dry run
 *   node write_worklogs.mjs plan.json --apply
 *
 * Input: the --out-plan file from balance_month.py, or any list of
 *   { date, key, delta|hours, comment? }.
 * Only positive deltas are written. Negative ones (reductions) are listed for the user:
 * worklogs created inside Tempo are not visible to the Jira API, so they can only be
 * shortened in the Tempo UI.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const envPath = process.env.ENV_FILE ?? path.resolve(here, "../../../.env");
const env = {};
for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
  if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
}
const JIRA = env.JIRA_BASE_URL.replace(/\/+$/, "");
const headers = {
  Authorization: "Basic " + Buffer.from(`${env.JIRA_EMAIL}:${env.JIRA_API_TOKEN}`).toString("base64"),
  Accept: "application/json",
  "Content-Type": "application/json"
};

const [file, flag] = process.argv.slice(2);
if (!file) throw new Error("usage: node write_worklogs.mjs <plan.json> [--apply]");
const apply = flag === "--apply";
const items = JSON.parse(fs.readFileSync(file, "utf8"));
const tz = process.env.WORKLOG_TZ ?? "+0300"; // Romania, summer time

const summaries = new Map();
async function summary(key) {
  if (!summaries.has(key)) {
    const r = await fetch(`${JIRA}/rest/api/3/issue/${key}?fields=summary`, { headers });
    summaries.set(key, r.ok ? (await r.json()).fields.summary : key);
  }
  return summaries.get(key);
}

let written = 0;
for (const it of items) {
  const hours = it.delta ?? it.hours;
  if (!it.key) { console.log(`SKIP ${it.date}: no ticket - ${it.reason ?? ""}`); continue; }
  if (hours < 0) { console.log(`MANUAL ${it.date} ${it.key} ${hours}h -> reduce in the Tempo UI`); continue; }
  const comment = it.comment ?? (await summary(it.key));
  if (!apply) { console.log(`DRY ${it.date} ${it.key} +${hours}h  "${comment}"`); continue; }
  const body = {
    timeSpentSeconds: Math.round(hours * 3600),
    started: `${it.date}T09:00:00.000${tz}`,
    comment: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: comment }] }] }
  };
  const r = await fetch(`${JIRA}/rest/api/3/issue/${it.key}/worklog?adjustEstimate=leave`, {
    method: "POST", headers, body: JSON.stringify(body)
  });
  const d = await r.json();
  console.log(`${r.status} ${it.date} ${it.key} +${hours}h ${d.id ?? JSON.stringify(d).slice(0, 200)}`);
  if (r.ok) written += 1;
}
if (apply) console.log(`written: ${written}`);
