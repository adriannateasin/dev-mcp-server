# Sinapsi activity-report UI: tested mechanics

Read this when you are the agent actually driving the browser, not when you are only
generating the prompt. Everything here was learned by watching the form misbehave, so
the workarounds matter more than they look.

Report URL shape:
`https://sinapsi.rinftech.cloud/Admin/P/DLC/DLC.Edit.aspx?T=DLC.Objects.Document&M=activity-reports&Id=|…|`

## The one thing that is not obvious

**The date of a saved activity comes from the calendar day you selected before clicking
"Add activity" — not from the "Dates" field in the dialog.**

The dialog shows a "Dates" input with the hint *"Select one or multiple dates"*, and its
datepicker really does accept several dates (the field renders `10/08,11/08,12/08`). It
does not matter. A dialog opened from a single day cell saves exactly one activity, on
that day, no matter what the field says. Editing that field — by hand, through the
datepicker, or via `$(el).datepicker('setDates', …)` — silently changes nothing.

To create the same line on several **consecutive** days, drag-select the range in the
calendar *first*. The popover then reads "N days selected" and one save produces N
activities. Non-consecutive days need one dialog each.

## Per-line sequence

1. **Select the day(s).**
   - Single day: click the day cell. Aim at the **date-number strip at the top of the
     cell** — clicking lower can land on an existing activity chip, which opens that
     activity for editing instead of the "Add activity" popover.
   - Consecutive range: drag from the first day to the last, starting in the **lower
     part** of the cell (the number strip and the chips swallow the drag).
   - Weekend cells are not selectable.
   - Confirm the popover says the day count you expect before continuing.

2. **Click `Add activity`** and wait ~5–9 s. The dialog is an ASP.NET partial postback
   and is genuinely slow. If the popover never appeared, the click missed — do not
   carry on, or you will fill a stale form.

3. **Project.** Open the dropdown, type the project code, wait 1–2 s for the async
   filter, then click the matching option. Typing and pressing Enter tends to commit
   whatever was highlighted before the filter resolved.

4. **Activity type.** Open the dropdown and **click the search box before typing** — the
   dropdown opens without keyboard focus in the search field, so keystrokes are silently
   swallowed. After typing, **check the group heading above the highlighted row**:
   `Design` exists under both **Software Development** and **SW Architecture**, and
   `Testing` also appears under Cybersecurity ("Penetration testing") and Quality
   Assurance. The three used by this workflow are:

   | Prompt says | Pick under |
   |---|---|
   | Software Development → Implementation | Software Development |
   | Software Development → Testing | Software Development |
   | Architecture → Design | **SW Architecture** |

5. **Hours.** **Triple-click the field, press Delete, then type the number.** `ctrl+a` is
   unreliable here: it sometimes selects the whole page instead of the field contents, so
   typing `4` into a field holding `8,00` gives `8,004`. The field renders back as
   `4,00` — that is correct, not an error.

6. **Description.** Click the field, type the text. Sinapsi rejects anything under 50
   characters, so pad naturally rather than truncating.

7. **Save.** Re-read every field, click `Save & close`, then wait ~10 s for the postback.
   Verify against the REPORT TOTAL in the right-hand summary before starting the next
   line — the calendar chip appears only after the postback finishes.

## Deleting

There is no bulk delete. Per activity: click its chip in Calendar view → **More →
Delete**. It deletes immediately, with no confirmation. The `More` menu only exists on
the dialog opened from the **calendar**; the one opened from List view has no delete.

The day popover also offers **`Remove activities`**, which clears the selected day(s) —
the closest thing to a bulk clear if you need to wipe a range.

Clearing a whole month is therefore N × (click chip → More → Delete), each needing a real
wait for the postback. Watch the REPORT TOTAL go down; that is the only reliable signal.

## Editing hours on existing activities (fast path)

Rebalancing a month means changing hours on lines that already exist. That part *is*
safely scriptable, because it never touches the select2 dropdowns:

1. Click the chip in Calendar view (a scripted `.click()` on `a.fc-day-grid-event` works).
   Locate it by the day cell it sits in *and* its description prefix — the same ticket
   often appears on several days.
2. In the opened dialog, check the Dates field shows the expected day and the Hours field
   the expected old value (guard against editing the wrong line), set the new value and
   fire `change`/`blur`.
3. `.click()` the `Save & close` link, wait ~10 s, and check the REPORT TOTAL moved by
   exactly the delta. Reload once at the end and re-read the per-type totals.

This path is coordinate-free, so it is unaffected by browser zoom (see below).

## Things that look like they should work and do not

- **Driving the select2 dropdowns from JavaScript.** `$(sel).select2('val', …)` destroys
  the widget's internal data; the underlying `<select>` then looks correct and the save
  silently no-ops. Appending an `<option>` and firing `change` throws inside the app's own
  handler. Use the dropdown UI.
- **Pressing `Escape`** to dismiss a dropdown. It closes the whole activity panel and
  loses the line.
- **Synthetic mouse events on a day cell** (`dispatchEvent(new MouseEvent(...))`). The
  calendar's day selection only responds to real pointer input; use actual clicks/drags.
  Chips, `More`, `Delete` and `Add activity` are ordinary links and *do* respond to
  scripted clicks.
- **Assuming screenshot pixels are page pixels.** Screenshots come back capped at 1568 px
  wide; when the window is wider, every coordinate must be scaled by
  `1568 / window.innerWidth`. Browser zoom breaks this further: at 90% zoom
  (`devicePixelRatio` 0.9) clicks land ~10% off. Prefer the coordinate-free scripted
  paths above whenever they exist.
- **Clicking worklog cards in the Tempo UI.** Tempo runs in a cross-origin iframe that
  ignores automated clicks, and opening the iframe URL on its own renders blank. Adding
  time goes through the Jira API (`write_worklogs.mjs`); shortening a Tempo-created
  worklog is a manual step for the user. Re-read element positions after each save — rows grow as
  chips are added, and the calendar reflows when the side panel opens.

## Failure modes worth recognising

- **A line silently vanished.** The postback in step 7 was not awaited, or `Save & close`
  was clicked at a stale coordinate. Re-check the report total before moving on.
- **The activity landed on the wrong day.** The day selection in step 1 missed; the
  "Dates" field never overrides it.
- **Hours read like `8,004` or `48`.** The clear in step 5 failed. Triple-click, Delete,
  retype.
- **Wrong activity type saved.** The search box was never focused (step 4), or `Design`
  was taken from the Software Development group instead of SW Architecture.
- **Dropdown stuck on "Searching…".** The async filter aborted, usually after a page or
  session hiccup. Close the panel, reload the report, and redo the line — waiting longer
  does not help.
- **Description rejected.** Under 50 characters. Expand it; do not abbreviate.

## The hard stop

Fill every line, run the verification block at the end of the generated prompt (line
count, report total, per-type totals, one activity type per work item), report the
result — and then stop. Never click `Send for approval`. Submission is the user's
decision and it is not reversible from inside the app; a wrong month sent for approval
has to be unwound by an administrator.
