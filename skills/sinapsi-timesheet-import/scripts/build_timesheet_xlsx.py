#!/usr/bin/env python3
"""
Turn the JSON emitted by fetch_tempo_worklogs.mjs into the
"Work Item | Key | Logged | <day columns>" spreadsheet that sinapsi_skill.py reads.

This is the bridge between Tempo and the prompt generator: the generator was written
against a Jira/Tempo spreadsheet export, and this produces the same shape from the API
(or from a hand-written JSON file, when the API token is dead and the numbers had to be
read out of the Tempo UI).

Usage:
    python build_timesheet_xlsx.py aug2026.json aug2026.xlsx
    python build_timesheet_xlsx.py aug2026.json aug2026.xlsx --summaries summaries.json

Input JSON: [{ "date": "2026-08-03", "hours": 4, "key": "ADC1-6642",
               "summary": "..." }, ...]

`summary` may be omitted per row if a --summaries map ({key: summary}) is supplied —
useful when the hours were read from the Tempo UI but the titles came from the Jira API.
"""
from __future__ import annotations

import argparse
import json
from datetime import date

import openpyxl


def day_label(iso: str) -> str:
    """2026-08-03 -> 03/Aug/26, the header format sinapsi_skill.py infers the month from."""
    y, m, d = (int(part) for part in iso.split("-"))
    return f"{d:02d}/{date(y, m, d).strftime('%b')}/{str(y)[2:]}"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("worklogs_json")
    ap.add_argument("out_xlsx")
    ap.add_argument("--summaries", default=None,
                    help="Optional JSON map {issue key: work item title}")
    args = ap.parse_args()

    rows = json.load(open(args.worklogs_json, encoding="utf-8"))
    summaries = {}
    if args.summaries:
        summaries = json.load(open(args.summaries, encoding="utf-8"))

    days = sorted({r["date"] for r in rows})

    keys: list[str] = []
    for r in rows:
        if r["key"] not in keys:
            keys.append(r["key"])

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Work Item", "Key", "Logged"] + [day_label(d) for d in days])

    for key in keys:
        mine = [r for r in rows if r["key"] == key]
        title = mine[0].get("summary") or summaries.get(key)
        if not title:
            raise SystemExit(f"No summary/title for {key}; pass --summaries or add it to the JSON")
        row = [title, key, sum(r["hours"] for r in mine)]
        for d in days:
            hours = sum(r["hours"] for r in mine if r["date"] == d)
            row.append(hours if hours else None)
        ws.append(row)

    wb.save(args.out_xlsx)
    print(f"rows={len(keys)} days={len(days)} total={sum(r['hours'] for r in rows)}h -> {args.out_xlsx}")


if __name__ == "__main__":
    main()
