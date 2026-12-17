# White-label builds (Evolution24 Field)

A brand is a skin and a menu over the same Round24 app and the same Supabase backend. Who sees
what is still decided by the workspace a person belongs to and their role there, enforced by RLS;
a brand can only narrow the menu, never add to it.

Brands live in `src/brand/brands.js` (plain data, unit-tested in `src/brand/__tests__`):
name, logo for light and dark, icons, theme colours, fonts, colour tokens, the workspace it is
for, the menu (which tabs, in what order for crew and office, and their labels) and the sign-in
note.

## How a build picks its brand

1. `VITE_BRAND` at build time (the clean way: `vite.brand.js` bakes the title, theme colour,
   icons, install name and a manifest of its own into `index.html`, so "Add to Home Screen"
   installs *Evolution24 Field*, not Round24).
2. The hostname, against each brand's `hosts`.
3. `?brand=evolution24` in the address, remembered on that device, for previews
   (`?brand=round24` clears it). Colours, logo and menu change; the install name and icon don't.
4. Otherwise Round24.

Signed in to a different workspace than the brand's `orgId`, a person sees a plain notice with a
link to round24.app instead of another company's skin.

## Evolution24 Field

- Crew menu: Receipts, Timer, Timesheet, Orders, Chat. Office: Reconcile first, then Receipts,
  Orders, Timesheets, Dashboard, Today, and the field-side tools (maintenance, turns, inspections,
  requests, calendar, properties, vendors, team, access, integrations, docs, settings). Leasing,
  P&L and the commercial side of Round24 are left out.
- evolution24.net's palette (paper, ink, bronze), Manrope (self-hosted, OFL), the Evolution24
  logo, light by default. A quiet "powered by Round24" in the sign-in fine print.
- Sign-in: **Continue with Google** for @evolution24.net accounts, a password one tap away
  (`signIn` in the brand). Installs from the browser as *Evolution24 Field*, with an Android
  adaptive icon and home-screen shortcuts, and starts offline.

## Deploying it at field.evolution24.net

1. Vercel → Add New Project → import the same repository again. Name it `evolution24-field`.
2. Settings → Environment Variables: the same `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
   as Round24, plus `VITE_BRAND=evolution24`. Deploy.
3. Settings → Domains: add `field.evolution24.net`, and the CNAME Vercel asks for at the DNS host
   for evolution24.net.
4. Supabase → Authentication → URL Configuration: add `https://field.evolution24.net/**` to the
   redirect URLs (already in `supabase/config.toml`), so password-reset links come back to it.
5. Supabase → Edge Functions → Secrets: `ALLOWED_ORIGINS=https://field.evolution24.net`, so the
   functions the app calls (receipt OCR, timecards, Rent Manager pulls, email, stock check, chat
   summary, getdek) accept it as an origin.
6. Google sign-in: create the OAuth client and turn on the Google provider, then apply
   `0060_domain_signin.sql` (docs/GOOGLE-SIGNIN.md). From then on anyone with an @evolution24.net
   Google account joins as crew on first sign-in.
7. Send the team **field.evolution24.net/install**: it shows each phone how to add the app to the
   home screen, and works before signing in. Invites (Access) are still there for office staff
   who aren't on Google; invite links use the address they are made on, so they land on
   field.evolution24.net.

`vercel.json` is shared; its CSP allows the self-hosted fonts (`font-src 'self'`).

## Adding another brand

Copy the `evolution24` entry with a new id, put its assets under `public/brands/<id>/`, set
`hosts` and `orgId`, and deploy a project with `VITE_BRAND=<id>`. The brand tests check that every
asset a brand points at exists.
