---
name: sinapsi-timesheet-import
description: Turn a month of logged time (a Jira/Tempo timesheet export, or worklogs pulled straight from the Tempo API) into a ready-to-run, line-by-line prompt for filling the Sinapsi activity report in the browser — descriptions cleaned, one activity type per ticket, optional randomised hours, and totals to verify against. Use whenever the user mentions Sinapsi, an activity report, a monthly timesheet, a pontaj, logging or importing hours into a time-tracking web app, or hands over a spreadsheet of per-day hours that has to be re-entered somewhere by hand.
---

# Sinapsi timesheet import

Sinapsi's activity report has to be filled one activity at a time, by hand, in a
browser. A month is typically 40–60 dialogs, each needing a project, an activity
type buried in a grouped dropdown, an hours value, and a description of at least
50 characters. Doing that from a spreadsheet by eye is where mistakes come from:
a skipped day, a description copied into the wrong line, hours that don't add up
to what was actually logged.

This skill removes the judgement from that job. The bundled script reads the
timesheet and emits an unambiguous specification — every line spelled out, plus
totals to check the result against — so the agent driving the browser is only
executing, never interpreting.

## What you need before running

Two things the spreadsheet does not reliably tell you:

- **Project code.** One code applies to every line. The default is `ADCOMMS`.
  If the user hasn't said and no previous run is in context, ask — a whole month
  filed under the wrong project is tedious to unwind.
- **Language.** Descriptions come out of the timesheet in English. If the report
  is filed in Romanian, use `--translate prompt` (see below).

The month label is inferred from the day column headers (`01/Jul/26` → `Jul
2026`), so you rarely need `--month`. Pass it only when the headers are unusual
or the user wants a different label.

## Getting the hours

The generator wants a `Work Item | Key | Logged | <day columns>` spreadsheet. Either the
user hands you one, or you build it from the source of truth:

```bash
# 1. pull the month out of Tempo (reads JIRA_*/TEMPO_* from the mcp-server .env)
node scripts/fetch_tempo_worklogs.mjs 2026-08-01 2026-08-31 aug2026.json

# 2. check and balance it (see next section) -> balanced.json, confirmed with the user

# 3. pivot the BALANCED month into the spreadsheet shape the generator expects
python scripts/build_timesheet_xlsx.py balanced.json aug2026.xlsx
```

The Node scripts read credentials from the mcp-server `.env` three levels up. When the
skill runs from anywhere else (e.g. an installed copy), point them at it:
`ENV_FILE=C:/adcomms/ai/mcp-server/.env node scripts/…` — the repo
(`C:\adcomms\ai\mcp-server\skills\sinapsi-timesheet-import`) is the source of truth.

If step 1 returns **401**, the `TEMPO_API_TOKEN` has expired — say so and ask for a fresh
one. Do **not** fall back to Jira's native worklog API: for this account it returns zero
entries for every month, because Tempo does not mirror worklogs back into Jira. The
manual fallback (reading the Tempo week view) is written up in
`docs/sinapsi-timesheet-import.md` in the mcp-server repo.

## Check and balance the month (mandatory, before generating anything)

Tempo is rarely complete: whole days are blank, some are under 8 h, some over. Sinapsi
must not be filled from an unbalanced month, and the two systems must end on the same
total. So after pulling the hours, always run the gap check and **confirm it with the
user before writing anything**:

```bash
# include the last days of the previous month in the JSON so a blank 1st can copy from them
python scripts/balance_month.py sep2026.json --month 2026-09 --through 2026-09-28 \
    --skip 2026-09-21,2026-09-22 --out-plan plan.json --out-balanced balanced.json
```

The script only proposes; it prints one line per change. Rules (agreed with the user):

| Day in Tempo | Proposed fix |
|---|---|
| Blank working day | Copy the tickets of the nearest previous working day with time (scaled to 8 h), else the next one |
| Under 8 h | Add the missing hours to that day's largest ticket |
| Over 8 h | Take the surplus off that day's largest ticket |
| Weekend / `--holidays` / `--skip` | Untouched |
| After `--through` (future days) | Untouched — plan these from the sprint (below) |

Then:

1. **Show the plan and ask.** Blank days especially: a blank can be leave, travel or an
   event rather than missing work. Ask per blank run, e.g. "21–25 Sep are empty — work
   to copy, leave, or travel?". Also ask whether Sinapsi should show exactly 8 h/day or
   randomised day totals (`--random-daily 4:12`) with the same month total.
2. **Write Tempo first**, then Sinapsi:
   `node scripts/write_worklogs.mjs plan.json` (dry run) → `... --apply`.
   It writes through the Jira API, which Tempo picks up within seconds and which keeps
   working when `TEMPO_API_TOKEN` is expired. **Reductions** (negative deltas) on
   worklogs created inside Tempo can't be reached through Jira — list them and ask the
   user to shorten them in the Tempo UI; the Tempo iframe does not accept automated
   clicks.
3. **Build Sinapsi from `balanced.json`**, not the raw pull, so the totals match.

Special cases the user has already decided:

- **Travel / events** (e.g. InnoTrans, 21–25 Sep 2026): Sinapsi has no travel activity
  type — file under **ADCOMMS → Other → Other** at 8 h/day with a description of the trip.
  In Tempo, log it on **ASP1-464** `[Evergreen] - Team management/Meetings/Testing`
  (NTL project) — not MSY-867.
- **Remaining days of the month** (after today): plan them from the user's current sprint
  tickets (`assignee = currentUser() AND sprint in openSprints()`), 8 h/day, and log them
  in Tempo as well. Prefer In Progress / Review tickets over To Do.

## Running the generator

```bash
# English descriptions, modern .xlsx
python scripts/sinapsi_skill.py aug2026.xlsx --project ADCOMMS > prompt.txt

# Romanian, with hours randomised so day totals vary between 4h and 12h
python scripts/sinapsi_skill.py aug2026.xlsx --translate prompt \
    --random-hours 1:12 --random-daily 4:12 > prompt.txt

# Legacy .xls, browser-LLM translates each description as it fills
python scripts/sinapsi_skill.py july.xls --translate prompt > prompt.txt
```

Options: `--project` (default `ADCOMMS`), `--month` (default: inferred),
`--sheet` (default: first/active sheet), `--translate` with `none` (English
verbatim, the default), `prompt` (keep English in the file, tell the browser
agent to translate while typing), or `api` (translate at build time, needs
network and a key), plus the randomisation flags below.

`--translate prompt` is usually the better of the two Romanian paths: it costs
no API call, and the translating model sees each description in the context of
the field it's about to type into. Reach for `api` when the user wants to read
and approve the Romanian text before any browser work starts.

Dependencies: `openpyxl` for `.xlsx`. Legacy `.xls` needs `xlrd==1.2.0` —
xlrd 2.x dropped `.xls` support entirely, and the script falls back to pandas
if the import fails. If a legacy file errors out, converting it to `.xlsx` once
is faster than fighting the pin.

## What the generator decides for you

These behaviours are deliberate; don't re-derive them by hand.

- **One activity type per work item.** Types are assigned per *ticket*, not per line, so
  the same ticket never appears as Implementation on Monday and Testing on Tuesday.
  Items are placed largest-first into whichever of
  Development:Implementation / Testing / Architecture:Design currently holds the fewest
  hours, which keeps the three roughly balanced. Pin one with
  `--type-override ADC1-6719=Testing`. The prompt ends with a per-work-item table so the
  invariant can be checked after the fill.
- **Blank and zero cells produce nothing.** Weekends and holidays disappear on
  their own — there is no separate weekend rule to maintain.
- **Descriptions get cleaned.** Bracket tags like `[NTL]` or `[APC]` are stripped
  from the sentence and folded into a trailing `(context: …)` note, the Jira key
  is dropped entirely, and anything short is padded past Sinapsi's 50-character
  minimum.
- **Hours can be randomised without changing the total.** `--random-daily MIN:MAX` gives
  each *day* a random total in that range and splits it across that day's lines;
  `--random-hours MIN:MAX` bounds the individual line values; `--random-per-day` keeps
  each day's original total and only varies the split. The month total always survives
  untouched, because that is the number reconciled against Tempo. A timesheet where every
  day reads exactly 8,00 looks generated, which is why this exists.
- **The prompt ends in a hard stop.** It carries the verification block and an
  explicit instruction not to click `Send for approval`.

## Handing off to the browser

The output is a prompt, not an action. Give the whole file to whatever is
driving Sinapsi — Claude in Chrome in this session, or a separate one.

If you are the agent doing the filling, read `references/ui-procedure.md` **before you
touch the browser**. The single most expensive thing to learn the hard way: the date of a
saved activity comes from the **calendar day you selected**, not from the "Dates" field in
the dialog, which accepts multiple dates and then ignores them. Multi-day lines need a
drag-select across the calendar. That file also documents the activity-type dropdown's
duplicate `Design` entry, the hours field's clearing quirk, deletion via `More → Delete`,
and the several things that look scriptable but silently no-op.

Finish by reporting the verification numbers from the end of the prompt — line
count, report total, per-type totals, one type per work item — and then stop.
Submission belongs to the user, and an activity report sent for approval against
the wrong month has to be unwound by an administrator.

## Adjusting it

The three types live in `ACTIVITY_TYPE_CYCLE` at the top of the script; reorder or
replace the pairs to change them. Assignment happens in `assign_activity_types` (per work
item, largest-first into the emptiest bucket) — move it if you want a different policy.
Tag handling and the 50-character padding are both in `clean_description`.
`translate_batch_api` is written against OpenAI and is a single function to repoint at
Anthropic or anything else.

One real limitation: the script assumes a single project across every line. A
timesheet spanning several projects needs a project column threaded through
`column_map` and `build_lines` — worth knowing before promising a clean run on
someone else's export.
