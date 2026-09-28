#!/usr/bin/env python3
"""
Check a month of Tempo worklogs for gaps and propose how to balance every working
day to a target (default 8 h). Nothing is written anywhere -- this prints a plan the
agent shows to the user for confirmation, plus machine-readable files to apply it.

Rules (agreed with the user, Sep 2026):
  * BLANK working day   -> copy the tickets of the nearest previous working day that
                           has time (scaled to the target), else the nearest next one.
                           Blank days are always CONFIRMED with the user first: a blank
                           can be leave, travel or an event rather than missing work.
  * UNDER the target    -> add the missing hours to that day's largest ticket.
  * OVER the target     -> take the surplus off that day's largest ticket.
  * Weekends, --holidays and --skip dates are never touched.
  * Days after --through (default: the whole month) are left alone -- future days are
    planned from the user's sprint tickets, not copied from the past.

Balancing happens in Tempo FIRST; Sinapsi is filled from the balanced result, so the
two month totals always match.

Usage:
    python balance_month.py sep2026.json --month 2026-09 --through 2026-09-18 \
        --skip 2026-09-21,2026-09-22 --out-plan plan.json --out-balanced balanced.json

Input JSON: [{ "date": "2026-09-02", "key": "ADC1-6850", "hours": 4 }, ...]
Outputs:
  --out-plan      [{date, key, delta, reason}]  (delta < 0 = reduce)  -> write_worklogs.mjs
  --out-balanced  the input rows with the plan applied               -> build_timesheet_xlsx.py
"""
from __future__ import annotations

import argparse
import calendar
import json
from collections import defaultdict
from datetime import date, timedelta


def parse_dates(text: str | None) -> set[str]:
    return {d.strip() for d in (text or "").split(",") if d.strip()}


def working_days(month: str, holidays: set[str], through: str | None) -> list[str]:
    y, m = (int(x) for x in month.split("-"))
    last = calendar.monthrange(y, m)[1]
    out = []
    for d in range(1, last + 1):
        iso = date(y, m, d).isoformat()
        if date(y, m, d).weekday() >= 5 or iso in holidays:
            continue
        if through and iso > through:
            continue
        out.append(iso)
    return out


def scale_to(tickets: dict[str, float], target: float) -> dict[str, float]:
    """Scale a day's {key: hours} to `target` whole hours, keeping proportions."""
    total = sum(tickets.values())
    scaled = {k: max(1, round(v * target / total)) for k, v in tickets.items()}
    diff = target - sum(scaled.values())
    biggest = max(scaled, key=scaled.get)
    scaled[biggest] += diff
    return {k: v for k, v in scaled.items() if v > 0}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("worklogs_json")
    ap.add_argument("--month", required=True, help="YYYY-MM")
    ap.add_argument("--target", type=float, default=8)
    ap.add_argument("--holidays", default="", help="Comma-separated ISO dates (public holidays)")
    ap.add_argument("--skip", default="", help="Comma-separated ISO dates to leave alone (leave, travel handled separately)")
    ap.add_argument("--through", default=None, help="Last date to balance (e.g. today); later days are left for sprint planning")
    ap.add_argument("--out-plan", default=None)
    ap.add_argument("--out-balanced", default=None)
    args = ap.parse_args()

    rows = json.load(open(args.worklogs_json, encoding="utf-8"))
    by_day: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    # Keep rows from neighbouring months too: they are valid copy sources for a blank
    # first/last day (e.g. 1 Sep copies 31 Aug). Only days inside --month are balanced.
    for r in rows:
        by_day[r["date"]][r["key"]] += r["hours"]

    holidays, skip = parse_dates(args.holidays), parse_dates(args.skip)
    days = [d for d in working_days(args.month, holidays, args.through) if d not in skip]
    tgt = args.target

    def nearest_source(day: str) -> tuple[str, dict[str, float]] | None:
        d0 = date.fromisoformat(day)
        # previous working day with time, looking back into the previous month too
        for step in list(range(1, 15)):
            cand = (d0 - timedelta(days=step)).isoformat()
            if by_day.get(cand):
                return cand, dict(by_day[cand])
        for step in range(1, 15):
            cand = (d0 + timedelta(days=step)).isoformat()
            if by_day.get(cand):
                return cand, dict(by_day[cand])
        return None

    plan = []
    for day in days:
        tickets = dict(by_day.get(day, {}))
        logged = sum(tickets.values())
        if logged == 0:
            src = nearest_source(day)
            if not src:
                plan.append({"date": day, "key": None, "delta": tgt, "reason": "blank, no source day found - ASK"})
                continue
            src_day, src_tickets = src
            for k, h in scale_to(src_tickets, tgt).items():
                plan.append({"date": day, "key": k, "delta": h, "reason": f"blank - copied from {src_day} (CONFIRM: work, leave or travel?)"})
        elif logged < tgt:
            k = max(tickets, key=tickets.get)
            plan.append({"date": day, "key": k, "delta": tgt - logged, "reason": f"under ({logged:g}h) - top up largest ticket"})
        elif logged > tgt:
            k = max(tickets, key=tickets.get)
            plan.append({"date": day, "key": k, "delta": tgt - logged, "reason": f"over ({logged:g}h) - trim largest ticket"})

    # Apply the plan to get the balanced month.
    balanced = defaultdict(lambda: defaultdict(float))
    for d, t in by_day.items():
        for k, h in t.items():
            balanced[d][k] += h
    for p in plan:
        if p["key"]:
            balanced[p["date"]][p["key"]] += p["delta"]

    print(f"Month {args.month}: {len(days)} working days to balance at {tgt:g}h "
          f"(skipped: {', '.join(sorted(skip)) or 'none'}; holidays: {', '.join(sorted(holidays)) or 'none'})")
    before = sum(sum(by_day.get(d, {}).values()) for d in days)
    after = sum(sum(balanced.get(d, {}).values()) for d in days)
    print(f"Logged on those days: {before:g}h -> after balancing: {after:g}h\n")
    if not plan:
        print("Every working day is already at target. Nothing to do.")
    for p in plan:
        sign = "+" if p["delta"] > 0 else ""
        print(f"  {p['date']}  {p['key'] or '???':<12} {sign}{p['delta']:g}h   {p['reason']}")
    reductions = [p for p in plan if p["delta"] < 0]
    if reductions:
        print("\nNOTE: reductions touch existing Tempo worklogs. Ones created in Tempo itself are not "
              "reachable through the Jira API and must be edited in the Tempo UI by the user.")

    if args.out_plan:
        json.dump(plan, open(args.out_plan, "w", encoding="utf-8"), indent=1)
    if args.out_balanced:
        out = [{"date": d, "key": k, "hours": h}
               for d in sorted(balanced) if d.startswith(args.month)
               for k, h in balanced[d].items() if h > 0]
        json.dump(out, open(args.out_balanced, "w", encoding="utf-8"), indent=1)


if __name__ == "__main__":
    main()
