# Round24

Every door, every round. Mobile-first field timer + desktop analytics portal for
property maintenance — every hour allocated to a property and unit, reconciled
automatically. Built with Vite + React + vanilla CSS.

Demo mode (no Supabase configured) runs on a fictional sample portfolio —
Northgate Property Co. — generated in `src/lib/demoData.js` on top of the same
buildings the rent roll, CAM and inspections use, dated relative to today. No
real customer data ships in the bundle; real portfolios live only in each
tenant's RLS-protected account. Pay period: weekly, Saturday start.

## Run locally
```bash
npm install
npm run dev        # → http://localhost:5173
```

## Build
```bash
npm run build      # → dist/
npm run preview
```

## Deploy to Vercel
1. Push this folder to a GitHub repo.
2. In Vercel: New Project → import the repo. Framework preset: **Vite**
   (build `vite build`, output `dist`). Deploy.
3. Settings → Domains → add `round24.app`.
4. In Namecheap → Advanced DNS, set:
   - A `@` → `76.76.21.21`  (use the IP Vercel shows if different)
   - CNAME `www` → `cname.vercel-dns.com.`
   Turn OFF Namecheap Domain Parking. SSL auto-issues in minutes.

## Architecture notes
- `src/styles/tokens.css` — the ONLY place colors live. Whitelabel theming =
  a brand's token overrides on top (`src/brand/`, setup: `docs/WHITELABEL.md`;
  `VITE_BRAND=evolution24 npm run build` is the Evolution24 Field app; its Google
  sign-in and install page: `docs/GOOGLE-SIGNIN.md`). Carries the brand language: black surface,
  black and white only, IBM Plex Mono for all data, Barlow Condensed caps, corner brackets, scanline, glitch-settle.
- `src/lib/rollups.js` — the query spine. Every view (tech / property / unit /
  period at day–year grain) is one reduce over the same timer set. Allocation
  provably reconciles: sum(by-property) === grand total.
- `src/lib/store.js` — data + range filtering (demo spine from `demoData.js`; cloud via `lib/backend`).
- `src/views/` — Dashboard, Field (live timer, offline-safe), Properties
  (drill to unit), Team (per-operator, pay-period grain).
- Notifications — bell + persisted feed in `src/lib/store.js`, "needs attention"
  in `src/lib/attention.js`, Web Push via `public/sw.js` + `supabase/functions/push-send`
  (setup: `docs/PUSH-SETUP.md`).
- Receipts → bank register — crew code each receipt (property, GL account,
  payment method); the office pins it to its Rent Manager bank-register line,
  chases lines with no receipt and closes the month by property × GL
  (`src/lib/expenses.js`, `src/views/Reconcile.jsx`; `docs/RECEIPTS.md`).
- Google timecards — timer hours written into each person's Google Sheets pay
  log through the workspace's Apps Script (`supabase/functions/timecard-push`;
  `docs/TIMECARDS-SETUP.md`).

## Next build steps
- receipt OCR → material cost on the same allocation spine (true job cost)
- pay-period lock + payroll CSV export + Excel import wizard
- warranty catcher, dispute packet
- Rent Manager read-only sync to replace seed properties/units
- service-worker caching for the real offline queue (`public/sw.js` carries Web Push today)
