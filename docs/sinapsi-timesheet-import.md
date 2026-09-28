# Monthly timesheet: Tempo → Sinapsi

Runbook for rebuilding a month of the Sinapsi activity report from the hours actually
logged in Tempo. Written after doing August 2026 end to end; the numbers in the worked
example are from that run.

The automation lives in [`skills/sinapsi-timesheet-import/`](../skills/sinapsi-timesheet-import/).
The skill is packaged so an agent can load it by name; the scripts are plain Node/Python
and run standalone.

## Why this exists

Sinapsi's activity report is filled one dialog at a time in a browser: project, activity
type from a grouped dropdown, hours, and a description of at least 50 characters. A month
is 40–60 of those. Re-typing them from a Tempo export by eye is where the mistakes come
from — a skipped day, hours that don't reconcile, the same ticket filed under three
different activity types.

The pipeline turns the month into an unambiguous line-by-line specification first, so the
browser work is pure execution and the result can be checked against totals afterwards.

## Pipeline

```
Tempo worklogs ──▶ worklogs.json ──▶ timesheet.xlsx ──▶ prompt.txt ──▶ Sinapsi (browser)
   (API or UI)      fetch_tempo_       build_timesheet_   sinapsi_        + verification
                    worklogs.mjs       xlsx.py            skill.py
```

### 1. Get the hours out of Tempo

```bash
cd skills/sinapsi-timesheet-import
node scripts/fetch_tempo_worklogs.mjs 2026-08-01 2026-08-31 aug2026.json
```

Credentials come from the repo's `.env` — the same `JIRA_*` / `TEMPO_*` variables the
[`worklog` connector](../connectors/worklog.js) uses. Nothing extra to configure.

**Time for this account lives only in Tempo.** Jira's native worklog API returns zero
entries for every month — the integration does not mirror worklogs back into issues. A
`worklogAuthor = currentUser()` JQL search coming back empty is expected and is *not*
evidence that nothing was logged, so there is no Jira fallback to reach for.

<details>
<summary><b>Fallback: reading the month out of the Tempo UI (when the token is dead)</b></summary>

If `fetch_tempo_worklogs.mjs` 401s, the `TEMPO_API_TOKEN` has expired — rotate it in
Tempo (Settings → API integration) and rerun. That is the fast path.

If a token genuinely isn't available, the month can be read from the Tempo web UI, one
week at a time, and hand-written into the JSON. The week view accepts a date in the URL:

```
https://adcdev.atlassian.net/plugins/servlet/ac/io.tempo.jira/tempo-app#!/my-work/week?type=LIST&date=2026-08-12
```

- The `date` parameter works; `#!/my-work/month` is a dead route.
- The app renders inside a cross-origin iframe and takes 20–30 s. Change the hash, then
  reload, then wait — a hash change alone does not re-render.
- Read **only the WORKLOGS section** of each day. The ACTIVITIES section underneath it is
  *planned* time and will inflate the month if you include it.
- Cover the whole month by stepping through the Sun–Sat weeks that overlap it.

Then write `[{ "date": "2026-08-03", "hours": 4, "key": "ADC1-6642" }, …]` by hand and
fill in the titles from the Jira API:

```bash
# bulk-fetch summaries for the keys you collected
curl -s -u "$JIRA_EMAIL:$JIRA_API_TOKEN" -H 'Content-Type: application/json' \
  -X POST "$JIRA_BASE_URL/rest/api/3/issue/bulkfetch" \
  -d '{"issueIdsOrKeys":["ADC1-6642","ADC1-6608"],"fields":["summary"]}' \
  | jq '[.issues[] | {(.key): .fields.summary}] | add' > summaries.json
```

</details>

### 1b. Check and balance the month — confirm with the user, then write Tempo

```bash
python scripts/balance_month.py sep2026.json --month 2026-09 --through 2026-09-28 \
    --out-plan plan.json --out-balanced balanced.json
node scripts/write_worklogs.mjs plan.json            # dry run
node scripts/write_worklogs.mjs plan.json --apply    # after the user confirms
```

Every working day is brought to 8 h: a **blank** day copies the nearest previous day's
tickets (else the next day's), an **under** day tops up its largest ticket, and an
**over** day trims it. The script only proposes — the agent shows the plan and asks,
because a blank day can be leave, travel or an event. Tempo is fixed first (through the
Jira API, which works even with an expired Tempo token), and Sinapsi is then built from
`balanced.json`, so both systems end on the same total.

Reductions on worklogs that were created inside Tempo can't be made through the Jira
API or by automated clicks in the Tempo iframe; the user shortens those by hand.

### 2. Pivot into the spreadsheet shape

```bash
python scripts/build_timesheet_xlsx.py aug2026.json aug2026.xlsx
# add --summaries summaries.json if the JSON rows have no "summary" field
```

Produces the `Work Item | Key | Logged | 03/Aug/26 | 04/Aug/26 | …` layout that the
generator was written against — the same shape as a Jira/Tempo spreadsheet export, so a
user-supplied export can be dropped in here instead.

### 3. Generate the fill specification

```bash
PYTHONIOENCODING=utf-8 python scripts/sinapsi_skill.py aug2026.xlsx \
    --project ADCOMMS --translate prompt \
    --random-hours 1:12 --random-daily 4:12 > prompt.txt
```

- `--translate prompt` keeps English in the file and instructs the browser agent to type
  Romanian, which is what the report is filed in.
- `--random-daily 4:12` gives each day a random total in that range and splits it across
  that day's lines; the **month total is preserved exactly**, because that is the number
  reconciled against Tempo. Without it every day reads `8,00`, which looks generated.
- `PYTHONIOENCODING=utf-8` matters on Windows: the prompt contains `→` and the default
  cp1252 stdout encoder crashes on it.

The output ends with a verification block (line count, report total, hours per activity
type) and a per-work-item table asserting that each ticket carries exactly one type.

### 4. Fill Sinapsi

Hand the whole `prompt.txt` to whatever is driving the browser, and read
[`references/ui-procedure.md`](../skills/sinapsi-timesheet-import/references/ui-procedure.md)
first. The mechanics that cost the most time to discover:

- **The date comes from the calendar day you select, not from the dialog's "Dates"
  field.** That field accepts multiple dates and then ignores them. Consecutive days need
  a drag-select across the calendar before `Add activity`; non-consecutive days need one
  dialog each.
- `Design` exists under both **Software Development** and **SW Architecture** — the
  prompt's `Architecture → Design` means the SW Architecture one.
- Deleting is per activity: chip → `More` → `Delete`, no confirmation, no bulk delete.
  Clearing a month is N of those, each needing a real wait for the postback.
- The select2 dropdowns cannot be driven from JavaScript; doing so breaks the widget and
  the save silently no-ops.
- Never press `Escape` — it closes the whole panel and loses the line.

### 5. Verify, then stop

Check against the prompt's verification block, reading the numbers back out of Sinapsi's
own summary panel:

- total activity lines,
- REPORT TOTAL hours,
- hours per activity type,
- each work item appearing exactly once in the type table.

Then **stop**. Do not click `Send for approval` — submission is the user's decision and
cannot be undone from inside the app; a wrong month sent for approval has to be unwound
by an administrator.

## Worked example — August 2026

| | |
|---|---|
| Source | 52 Tempo worklogs, 168 h across 21 working days |
| Token status | `TEMPO_API_TOKEN` expired (401) — hours read from the Tempo week view |
| Cleared first | 42 pre-existing Sinapsi lines, 136 h |
| Filled | 52 lines, 168,00 h |
| Per type | Testing 56,0 h · Design 56,0 h · Implementation 56,0 h (14 / 19 / 19 lines) |
| Day totals | randomised 5–12 h (e.g. 3 Aug 7 h, 10 Aug 11 h, 26 Aug 12 h, 31 Aug 5 h) |
| Work items | 16 tickets, each with exactly one activity type |
| Status left as | `Todo` — not submitted |

Roughly 90 minutes of browser work: ~15 s per delete and ~60 s per new line, since every
dialog is an ASP.NET partial postback that has to be awaited.

## Worked example — September 2026

| | |
|---|---|
| Tempo as found | 64 h over 1–18 Sep with 4 blank days (1, 15, 16, 18) and uneven days (3–10 h); 21–25 empty (InnoTrans travel) |
| Balanced in Tempo | Blanks copied from the previous day, under/over days topped up/trimmed on their largest ticket |
| Travel week | 40 h — Sinapsi ADCOMMS → Other → Other; Tempo on ASP1-464 (created for this) |
| 28–30 Sep | 24 h planned from sprint tickets, logged in both systems |
| Result | 22 working days × 8 h = **176 h** in Tempo and Sinapsi; Sinapsi day totals randomised 4–12 h by user choice |
| Manual step | 8 Sep ADC1-6552 4 h → 2 h in the Tempo UI (Tempo-created worklog) |

## Gotchas that cost time

- **Screenshot pixels are not page pixels.** Screenshots come back capped at 1568 px wide.
  When the window is wider, scale every coordinate by `1568 / window.innerWidth`, and
  re-read element positions after each save — rows grow as chips are added and the
  calendar reflows when the side panel opens.
- **Verify after every save.** Read the REPORT TOTAL back before starting the next line. A
  missed `Save & close` click looks identical to a successful one until you check.
- **The Tempo iframe ignores scripted clicks.** Its own header tabs only respond to real
  pointer input, and cross-origin means no DOM access — hence the URL-driven week paging
  in the fallback above.
