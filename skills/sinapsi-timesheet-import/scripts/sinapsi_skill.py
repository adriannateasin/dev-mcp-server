"""
Sinapsi Activity-Report Import  (v3)
====================================
Ingest an XLS or XLSX timesheet (Work Item | Key | Logged | <day columns...>)
and produce a browser-LLM prompt that fills the Sinapsi activity report.

This is a prompt GENERATOR. It never touches the browser. Hand its stdout to
whatever agent is driving Sinapsi.

Translation modes (--translate):
    none    -> English verbatim (default)
    prompt  -> keep English, but instruct the browser-LLM to translate each
               description to Romanian (>=50 chars) as it fills
    api     -> translate now, in this script, via an LLM API

Activity type ALTERNATES per line:
    Development:Implementation -> Testing -> Architecture:Design

Deps:
    pip install openpyxl          # .xlsx
    pip install pandas xlrd==1.2.0  # legacy .xls (xlrd 2.x dropped .xls)
    pip install openai            # only if --translate api

Usage:
    python sinapsi_skill.py timesheet.xls  --translate prompt > prompt.txt
    python sinapsi_skill.py timesheet.xlsx --translate api --project ADCOMMS > prompt.txt
"""

from __future__ import annotations
import argparse
import random
import os
import re
import sys
from dataclasses import dataclass

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

ACTIVITY_TYPE_CYCLE = [
    ("Software Development", "Implementation"),
    ("Software Development", "Testing"),
    ("Architecture",         "Design"),
]

BRACKET_TAG_RE = re.compile(r"\[[^\]]*\]")
MIN_DESC_CHARS = 50


# ---------------------------------------------------------------------------
# Data model
# ---------------------------------------------------------------------------

@dataclass
class ActivityLine:
    day_label: str
    hours: float
    work_item: str
    key: str
    description: str = ""       # cleaned English text
    description_ro: str = ""    # Romanian (filled only by --translate api)
    activity_type: tuple = ()


# ---------------------------------------------------------------------------
# Ingestion — supports both .xls and .xlsx
# ---------------------------------------------------------------------------

def load_rows(path: str, sheet: str | None = None):
    """Return (header, data_rows) from .xls or .xlsx, auto-detected by suffix."""
    ext = os.path.splitext(path)[1].lower()

    if ext == ".xlsx":
        rows = _load_xlsx(path, sheet)
    elif ext == ".xls":
        rows = _load_xls(path, sheet)
    else:
        rows = _load_with_pandas(path, sheet)  # last resort: let pandas sniff it

    header_idx = None
    for i, r in enumerate(rows):
        if any(isinstance(c, str) and c.strip().lower() == "work item" for c in r):
            header_idx = i
            break
    if header_idx is None:
        raise SystemExit(
            f"Could not find a header row containing 'Work Item' in {path}"
            + (f" (sheet {sheet!r})" if sheet else "")
            + ".\nCheck --sheet, or confirm the export still uses the "
              "'Work Item | Key | Logged | <days>' layout."
        )

    header = [str(c).strip() if c is not None else "" for c in rows[header_idx]]
    data = rows[header_idx + 1:]
    return header, data


def _load_xlsx(path, sheet):
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb[sheet] if sheet else wb.active
    return [[c.value for c in r] for r in ws.iter_rows()]


def _load_xls(path, sheet):
    """Legacy binary .xls via xlrd; fall back to pandas if needed."""
    try:
        import xlrd
        book = xlrd.open_workbook(path)
        sh = book.sheet_by_name(sheet) if sheet else book.sheet_by_index(0)
        rows = []
        for r in range(sh.nrows):
            row = []
            for c in range(sh.ncols):
                cell = sh.cell(r, c)
                # normalise xlrd's float-y ints (8.0 -> 8) for hour cells
                v = cell.value
                if cell.ctype == xlrd.XL_CELL_NUMBER and float(v).is_integer():
                    v = int(v)
                row.append(v if v != "" else None)
            rows.append(row)
        return rows
    except Exception:
        return _load_with_pandas(path, sheet)


def _load_with_pandas(path, sheet):
    import pandas as pd
    # header=None so we keep the raw grid and locate 'Work Item' ourselves
    df = pd.read_excel(path, sheet_name=sheet or 0, header=None)
    return df.where(pd.notnull(df), None).values.tolist()


def column_map(header: list[str]) -> dict:
    idx = {name.lower(): i for i, name in enumerate(header) if name}
    logged_i = idx.get("logged")
    day_cols = []
    for i, name in enumerate(header):
        if logged_i is not None and i <= logged_i:
            continue
        if not name or name.strip().lower() == "total":
            continue
        if re.search(r"\d", name):
            day_cols.append((i, name))
    return {"work": idx.get("work item"), "key": idx.get("key"),
            "logged": logged_i, "days": day_cols}


# ---------------------------------------------------------------------------
# Cleaning
# ---------------------------------------------------------------------------

def clean_description(work_item: str) -> str:
    tags = BRACKET_TAG_RE.findall(work_item)
    tag_words = " ".join(t.strip("[]") for t in tags)
    core = BRACKET_TAG_RE.sub("", work_item).strip(" -–")
    core = re.sub(r"\s{2,}", " ", core)
    desc = f"{core} (context: {tag_words})" if tag_words else core
    if len(desc) < MIN_DESC_CHARS:
        desc = f"{desc} — activity logged from the imported timesheet"
    return desc.strip()


# ---------------------------------------------------------------------------
# Translation — offloaded to an LLM
# ---------------------------------------------------------------------------

def translate_batch_api(texts: list[str]) -> list[str]:
    """
    Translate English -> Romanian via an LLM API, preserving technical terms
    and keeping each result >=50 chars. Swap the client for your provider.
    Requires OPENAI_API_KEY (or adapt to Anthropic, etc.).
    """
    from openai import OpenAI
    client = OpenAI()

    numbered = "\n".join(f"{i+1}. {t}" for i, t in enumerate(texts))
    sys_prompt = (
        "You are a professional technical translator. Translate each numbered "
        "line from English to Romanian. Keep technical acronyms (NTL, APC, SFTP, "
        "OTA, 2FA, CCB, SQL, MH, TCIS, etc.) and product names unchanged. Each "
        "translation must be at least 50 characters; expand naturally if needed. "
        "Return ONLY the same numbering, one translation per line."
    )
    resp = client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[{"role": "system", "content": sys_prompt},
                  {"role": "user", "content": numbered}],
        temperature=0.2,
    )
    out = resp.choices[0].message.content.strip().splitlines()
    cleaned = [re.sub(r"^\s*\d+\.\s*", "", line).strip() for line in out]

    # pad/repair length + guard against count mismatch
    result = []
    for i, t in enumerate(texts):
        ro = cleaned[i] if i < len(cleaned) and cleaned[i] else t
        if len(ro) < MIN_DESC_CHARS:
            ro = f"{ro} — activitate înregistrată din pontajul importat"
        result.append(ro)
    return result


# ---------------------------------------------------------------------------
# Build lines with rotating activity type
# ---------------------------------------------------------------------------

def _cell(row, i):
    """Safe cell access — exported grids often have ragged trailing rows."""
    if i is None or i >= len(row):
        return None
    return row[i]


def _num(v) -> float:
    """Parse an hours cell. Tolerates '4,00' / '4.5' / 4 / None."""
    if v is None:
        return 0.0
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return 0.0


def parse_hours_range(text: str | None) -> tuple[int, int] | None:
    """Parse --random-hours "1:16" into (1, 16)."""
    if not text:
        return None
    try:
        lo_s, _, hi_s = text.partition(":")
        lo, hi = int(lo_s), int(hi_s)
    except ValueError:
        raise SystemExit(f"--random-hours expects MIN:MAX, e.g. 1:16 (got {text!r})")
    if lo < 1 or hi < lo:
        raise SystemExit(f"--random-hours needs 1 <= MIN <= MAX (got {lo}:{hi})")
    return lo, hi


def _spread(rng, total: int, k: int, lo: int, hi: int, what: str) -> list[int]:
    """Split `total` into k integers, each within [lo, hi]. Raises if impossible."""
    if not (k * lo <= total <= k * hi):
        raise SystemExit(
            f"Cannot split {total}h across {k} {what} at {lo}-{hi} each "
            f"(possible range {k * lo}-{k * hi}). Widen the range."
        )
    # Deal the remainder out one hour at a time. Handing out big random chunks
    # saturates whichever bucket is picked first, which piles results onto the
    # floor and the cap; single units land in a natural spread around the mean.
    alloc = [lo] * k
    open_idx = [i for i in range(k) if hi > lo]
    for _ in range(total - k * lo):
        i = rng.choice(open_idx)
        while alloc[i] >= hi:
            open_idx.remove(i)
            i = rng.choice(open_idx)
        alloc[i] += 1
    return alloc


def randomize_hours(lines: list["ActivityLine"], lo: int, hi: int, seed: int,
                    per_day: bool = False, daily: tuple | None = None) -> None:
    """
    Replace each line's hours with a random integer, WITHOUT changing the grand
    total the timesheet was built from. That total is what gets reconciled against
    Tempo, so it is the one number that must survive untouched.

    Three modes, in increasing order of how much they preserve:

      daily=(min,max)  Each DAY gets a random total in [min,max], then that total
                       is split randomly across the day's lines. Day totals vary,
                       the month still lands exactly on target. This is the useful
                       one: a timesheet where every day reads 8,00 looks generated.
      per_day=True     Each day keeps its ORIGINAL total; only the split varies.
      neither          Lines are randomised across the whole month, so day totals
                       fall where they may - which can produce a 30-hour Tuesday.

    A day's floor is raised to its line count, since every line needs at least 1h.
    """
    rng = random.Random(seed)
    total = int(round(sum(ln.hours for ln in lines)))

    if daily is None and not per_day:
        for ln, h in zip(lines, _spread(rng, total, len(lines), lo, hi, "lines")):
            ln.hours = float(h)
        return

    days: dict = {}
    for ln in lines:
        days.setdefault(ln.day_label, []).append(ln)
    keys = sorted(days, key=lambda d: (d[-2:], d[3:6], d[:2]))

    if daily is None:
        day_totals = [int(round(sum(l.hours for l in days[k]))) for k in keys]
    else:
        dmin, dmax = daily
        floors = [max(dmin, len(days[k]) * lo) for k in keys]
        caps = [dmax] * len(keys)
        if sum(floors) > total or total > sum(caps):
            raise SystemExit(
                f"Cannot fit {total}h into {len(keys)} days at {dmin}-{dmax}h "
                f"(possible range {sum(floors)}-{sum(caps)}h). Widen --random-daily."
            )
        day_totals = list(floors)
        open_idx = [i for i in range(len(keys)) if caps[i] > floors[i]]
        for _ in range(total - sum(floors)):
            i = rng.choice(open_idx)
            while day_totals[i] >= caps[i]:
                open_idx.remove(i)
                i = rng.choice(open_idx)
            day_totals[i] += 1

    for key, dtot in zip(keys, day_totals):
        group = days[key]
        cap = min(hi, dtot - (len(group) - 1) * lo)
        for ln, h in zip(group, _spread(rng, dtot, len(group), lo, cap, f"lines on {key}")):
            ln.hours = float(h)


def work_item_id(ln: "ActivityLine") -> str:
    """Stable identity for a work item: the Jira key when present, else the summary."""
    return ln.key.strip().upper() if ln.key else ln.work_item.strip().lower()


def parse_type_overrides(text: str | None) -> dict:
    """
    Parse --type-override "ADC1-6719=Implementation,ADC1-6725=Testing".
    The value matches an option name in ACTIVITY_TYPE_CYCLE, case-insensitively.
    """
    if not text:
        return {}
    by_option = {opt.lower(): (grp, opt) for grp, opt in ACTIVITY_TYPE_CYCLE}
    out = {}
    for chunk in text.split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        if "=" not in chunk:
            raise SystemExit(f"--type-override entry {chunk!r} must look like KEY=Option")
        key, _, option = chunk.partition("=")
        resolved = by_option.get(option.strip().lower())
        if resolved is None:
            allowed = ", ".join(opt for _, opt in ACTIVITY_TYPE_CYCLE)
            raise SystemExit(f"Unknown activity type {option.strip()!r}; expected one of: {allowed}")
        out[key.strip().upper()] = resolved
    return out


def assign_activity_types(lines: list["ActivityLine"], overrides: dict | None = None) -> None:
    """
    Give every line of the SAME work item the SAME activity type.

    A timesheet reads as nonsense when one ticket is filed under Implementation on
    Monday, Testing on Tuesday and Design on Wednesday, which is what a per-line
    rotation produces. So the unit of assignment is the work item, not the line.

    Items are assigned largest-first into whichever type currently holds the fewest
    hours. Largest-first matters: placing the big items while all three buckets are
    still open is what lets the small ones even the totals out at the end. Explicit
    overrides are honoured first and still count toward the load.
    """
    overrides = overrides or {}
    totals = {pair: 0.0 for pair in ACTIVITY_TYPE_CYCLE}
    hours, members = {}, {}
    for ln in lines:
        wid = work_item_id(ln)
        hours[wid] = hours.get(wid, 0.0) + ln.hours
        members.setdefault(wid, []).append(ln)

    decided = {}
    for wid, pair in ((w, overrides[w]) for w in hours if w in overrides):
        decided[wid] = pair
        totals[pair] += hours[wid]

    # Sort by descending hours, then by id so equal-sized items assign deterministically.
    for wid in sorted((w for w in hours if w not in decided), key=lambda w: (-hours[w], w)):
        pair = min(ACTIVITY_TYPE_CYCLE, key=lambda p: (totals[p], ACTIVITY_TYPE_CYCLE.index(p)))
        decided[wid] = pair
        totals[pair] += hours[wid]

    for wid, pair in decided.items():
        for ln in members[wid]:
            ln.activity_type = pair


def build_lines(header, data, translate: str, overrides: dict | None = None,
                random_hours: tuple | None = None, seed: int = 0,
                random_per_day: bool = False, random_daily: tuple | None = None) -> list[ActivityLine]:
    cm = column_map(header)
    lines: list[ActivityLine] = []

    # Day-major order: this is the order the browser agent will fill them in.
    for col_i, day_label in cm["days"]:
        for row in data:
            wi = _cell(row, cm["work"])
            if not wi or str(wi).strip().lower() == "total":
                continue
            hours = _num(_cell(row, col_i))
            if hours <= 0:
                continue
            key_cell = _cell(row, cm["key"])
            key = str(key_cell).strip() if key_cell else ""
            lines.append(ActivityLine(
                day_label=str(day_label).strip(),
                hours=hours,
                work_item=str(wi).strip(),
                key=key,
                description=clean_description(str(wi)),
            ))

    if random_hours and lines:
        randomize_hours(lines, random_hours[0], random_hours[1], seed, random_per_day, random_daily)
    assign_activity_types(lines, overrides)

    if translate == "api" and lines:
        translations = translate_batch_api([ln.description for ln in lines])
        for ln, ro in zip(lines, translations):
            ln.description_ro = ro

    return lines


# ---------------------------------------------------------------------------
# Prompt emission
# ---------------------------------------------------------------------------

def fmt_hours(h: float) -> str:
    return str(int(h)) if float(h).is_integer() else str(h)


def infer_month(lines) -> str | None:
    """
    Derive a report label like 'Jul 2026' from day headers such as '01/Jul/26'.
    Guessing beats a stale --month default, which silently mislabels the report.
    """
    for ln in lines:
        m = re.search(r"([A-Za-z]{3,})[/\-\s](\d{2,4})\s*$", ln.day_label)
        if m:
            mon, yr = m.group(1)[:3].title(), m.group(2)
            return f"{mon} {'20' + yr if len(yr) == 2 else yr}"
    return None


def build_prompt(lines, project, month, translate, hours_range=None, seed=None) -> str:
    days = {}
    for ln in lines:
        days.setdefault(ln.day_label, []).append(ln)
    total = sum(ln.hours for ln in lines)

    o = [f"# Sinapsi Activity Report — {month} Import Instructions\n"]
    o.append(
        f"Goal: fill the '{month}' report to mirror the imported timesheet — "
        f"{fmt_hours(total)}h across {len(days)} working days. Project = {project}. "
        f"Activity type ALTERNATES per line: Development:Implementation → Testing → "
        f"Architecture:Design. Skip empty days. Do NOT click 'Send for approval'.\n"
    )

    if translate == "prompt":
        o.append(
            "## Translation instruction\n"
            "Each description below is in English. Before typing it into the "
            "Activity description field, TRANSLATE it to Romanian, keeping technical "
            "acronyms (NTL, APC, SFTP, OTA, 2FA, CCB, SQL, MH, TCIS) unchanged, and "
            "ensure the Romanian text is at least 50 characters.\n"
        )

    o.append("## Per-day schedule")
    for day, day_lines in days.items():
        day_total = sum(l.hours for l in day_lines)
        o.append(f"- {day}: {len(day_lines)} line(s), {fmt_hours(day_total)}h")
    o.append("")

    if hours_range:
        o.append("## Hours were randomised")
        o.append(f"Each line carries a random {hours_range[0]}-{hours_range[1]}h value (seed {seed}); "
                 f"only the REPORT TOTAL below is guaranteed to match Tempo. Type the hours EXACTLY "
                 f"as written per line - do not assume 8h days.")
        o.append("")

    o.append("## UI procedure per line")
    o.append(
        f"1. Calendar view: click the day cell, then 'Add activity'; wait ~2s.\n"
        f"2. Project: open dropdown, type {project}, wait ~1–2s, click the {project} option.\n"
        "3. Activity type: open dropdown, CLICK THE SEARCH BOX FIRST, type the option "
        "name, verify the highlighted row under its group, then click it.\n"
        "4. Hours: TRIPLE-CLICK the field, press Delete, type the number (ctrl+a is "
        "unreliable). Renders as e.g. 4,00.\n"
        "5. Description: click field, type the text (≥50 chars).\n"
        "6. Verify all fields, click 'Save & close', wait ~3s for postback.\n"
    )

    o.append("## Line-by-line specification")
    for i, ln in enumerate(lines, 1):
        grp, opt = ln.activity_type
        text = ln.description_ro if (translate == "api" and ln.description_ro) else ln.description
        o.append(
            f"{i:>2}. Day {ln.day_label} | Project {project} | "
            f"Activity type: {grp} → {opt} | Hours {fmt_hours(ln.hours)} | "
            f"Description: \"{text}\""
        )

    o.append("\n## Verification")
    o.append(f"- Total activity lines = {len(lines)}.")
    o.append(f"- REPORT TOTAL must equal {fmt_hours(total)}h.")
    tallies = {}
    for ln in lines:
        tallies[ln.activity_type] = tallies.get(ln.activity_type, 0) + ln.hours
    for (grp, opt), h in tallies.items():
        o.append(f"- {grp} → {opt}: {fmt_hours(h)}h.")

    o.append("")
    o.append("## Activity type per work item")
    o.append("Every line of a work item carries the SAME type. If one appears twice below, the fill is wrong.")
    seen = {}
    for ln in lines:
        seen.setdefault((ln.key or ln.work_item, ln.activity_type), 0)
        seen[(ln.key or ln.work_item, ln.activity_type)] += ln.hours
    for (item, (grp, opt)), h in sorted(seen.items(), key=lambda kv: -kv[1]):
        o.append(f"- {item}: {grp} → {opt} ({fmt_hours(h)}h)")
    o.append("- STOP. Do NOT click 'Send for approval'. The user reviews and submits.")
    return "\n".join(o)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(
        description="Sinapsi timesheet (.xls/.xlsx) → browser-LLM prompt")
    ap.add_argument("xls", help="Path to the .xls or .xlsx timesheet")
    ap.add_argument("--sheet", default=None, help="Worksheet name (default: first/active)")
    ap.add_argument("--project", default="ADCOMMS", help="Sinapsi project code for every line")
    ap.add_argument("--month", default=None,
                    help="Report label for the heading (default: inferred from the day columns)")
    ap.add_argument("--translate", choices=["none", "api", "prompt"], default="none",
                    help="none=English; api=translate now via LLM; prompt=let the browser-LLM translate")
    ap.add_argument("--type-override", default=None,
                    help='Pin work items to a type, e.g. "ADC1-6719=Implementation,ADC1-6725=Testing". '
                         "Everything else is balanced automatically.")
    ap.add_argument("--random-hours", default=None, metavar="MIN:MAX",
                    help='Randomise each line to MIN..MAX hours while keeping the SAME grand total, e.g. "1:16".')
    ap.add_argument("--random-per-day", action="store_true",
                    help="With --random-hours, randomise within each day so daily totals also stay intact.")
    ap.add_argument("--random-daily", default=None, metavar="MIN:MAX",
                    help='Give each DAY a random total in MIN..MAX hours (month total unchanged), e.g. "4:12".')
    ap.add_argument("--random-seed", type=int, default=20260801,
                    help="Seed for --random-hours; printed in the output so a report can be reproduced.")
    args = ap.parse_args()

    header, data = load_rows(args.xls, args.sheet)
    hours_range = parse_hours_range(args.random_hours)
    daily_range = parse_hours_range(args.random_daily)
    lines = build_lines(header, data, args.translate, parse_type_overrides(args.type_override),
                        hours_range, args.random_seed, args.random_per_day, daily_range)
    if not lines:
        print("No activity lines found — every day cell was blank or zero.",
              file=sys.stderr)
    month = args.month or infer_month(lines) or "the current month"
    print(build_prompt(lines, args.project, month, args.translate, hours_range, args.random_seed))


if __name__ == "__main__":
    main()
