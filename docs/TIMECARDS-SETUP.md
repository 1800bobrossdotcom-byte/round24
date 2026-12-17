# Google timecards: the field timer writes into the pay logs

Evolution24 keeps each person's hours in a pay log: a Google Sheet per person, laid out by
evolution24.net's `tools/pay-log/make.py` (a row per day, six property + hours slots across it).
With this set up, when someone stops a timer in the app, or an entry on the timesheet is added,
changed or deleted, that person's whole day is written into that day's row of their pay log:
hours per property, in the free slots.

```
Field timer / Timesheet ──► timecard-push (Supabase, holds the token) ──► Apps Script web app ──► pay log
                                     │                                     (evolution24.net/tools/pay-log/Timecards.gs)
                                     └── timecard_days: how each day went, shown on the timesheet
```

- **Hand-typed hours are never touched.** The app marks its own slots with a cell note starting
  "Round24"; on every send it clears and rewrites only those. Delete a note and that slot is the
  person's from then on.
- **Safe to resend.** Each send carries the whole day, so a retry, an edit or a delete just puts
  the day right; sending the same day twice changes nothing.
- **Property names** are matched to the pay log's own list ("301 Central Ave" → "301 Central
  Avenue", "179-189 St Paul" → "181 St. Paul"). A name that doesn't fit for sure goes in as the
  app has it, and is reported. Time with no property goes in as Evolution24 Admin.
- **What can go wrong is shown** on the person's timesheet: a day not on the pay log (a new year
  needs a new pay log), all six slots already taken, no pay log linked.
- The token never reaches a browser: it is stored in `timecard_config`, which has no RLS policies;
  only the `timecard-push` function (service role) reads it. Crew can send only their own days.
- The script writes only to Google Sheets named "Pay Log" (not the template) inside the pay-logs
  folder it is given.

## Setup

1. **Database:** apply `supabase/migrations/0059_google_timecards.sql`.
2. **Function:** `supabase functions deploy timecard-push`. If the white-label app is used, set the
   `ALLOWED_ORIGINS` secret (see WHITELABEL.md).
3. **Apps Script** (about ten minutes; full steps at the top of `Timecards.gs`):
   script.google.com → New project "Evolution24 timecards" → paste
   `evolution24.net/tools/pay-log/Timecards.gs`, use `timecards.appsscript.json` as its manifest,
   set `PAY_LOGS_FOLDER` to the pay-logs folder's address, run `setup` (it lists the pay logs it
   can see and prints the token), then Deploy → Web app, *Execute as: Me*, *Who has access:
   Anyone*. The deploying account needs Edit access to every pay log.
4. **In the app:** Integrations → Google timecards: paste the web app URL and the token, Save →
   Find pay logs → choose each person's (or "Link by name", which links everyone whose pay log's
   name cell matches their name in the app exactly once).
5. **Catch up:** "Send every linked person's days since …" writes the days already logged.

People need field work turned on (Team) to have timer hours; someone with two roles at two rates
keeps two pay logs, and is linked to the one their app hours belong on.

## Checking it

- `node scripts/test-timecards.cjs` in evolution24.net runs the real script against a pay log
  made by make.py (needs Python with openpyxl).
- On the timesheet, a person with a linked pay log sees "Pay log · N days on the timecard" and any
  day that needs attention, with Retry.
