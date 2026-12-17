# Google sign-in and installing the app (Evolution24 Field)

The team opens **field.evolution24.net/install** on their phone, adds the app to the home screen,
and taps **Continue with Google** with their @evolution24.net account. The first time, they join
the Evolution24 workspace as crew, with a field seat, so the timer and receipts work at once. No
invites to send.

## Who gets in

- A Google account whose **verified** email ends in `@evolution24.net` (the domain claimed in
  `org_email_domains`, migration `0060_domain_signin.sql`) and who is in no workspace yet: joins
  as **crew** (role `tech`) with an active operator seat named after their Google profile.
- Anyone else who signs in with Google gets a plain "this app is for Evolution24 Properties"
  screen and can only sign out. They hold no seat, so row-level security shows them nothing.
- A typed-in email/password on the domain is **not** enough on its own: the seat needs a verified
  Google identity. Office staff who aren't on Google still sign in with a password ("Sign in with
  email and password instead") using an invite, as before.
- The office promotes people to manager or admin in **Team**, as before.

`join_by_email_domain()` is what decides this, in the database. The `hd=evolution24.net` that the
app sends to Google only narrows the account picker; it is a hint, not a lock.

## Taking someone off the team

- **Remove them in Team.** That deletes their seat, which takes away their access to the data at
  once (row-level security), and records the removal so signing in with Google again does not put
  them back. Adding them back with an invite clears the record.
- **Suspending them in Google Workspace** stops them signing in again, but a phone that is already
  signed in keeps its session until it expires. Remove them in Team as well. To make every session
  re-check with Google regularly, set a time-box under Supabase → Authentication → Sessions (it
  applies to every Round24 workspace on this project, so agree it with the Round24 side first).

## One-time setup

### 1. A Google OAuth client (Evolution24's Google Cloud)

1. Sign in to <https://console.cloud.google.com> as an evolution24.net admin and create a project,
   e.g. *Evolution24 Field*.
2. **APIs & Services → OAuth consent screen**: user type **Internal**. Internal means only
   accounts in the evolution24.net Workspace can use it at all, a second lock on top of the
   database check. App name *Evolution24 Field*, support email, logo if wanted. Scopes: the
   defaults (`email`, `profile`, `openid`) are all it needs.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type *Web
   application*:
   - Authorised JavaScript origins: `https://field.evolution24.net`
   - Authorised redirect URIs: `https://<project-ref>.supabase.co/auth/v1/callback` (Supabase
     shows the exact one under Authentication → Sign In / Providers → Google).
4. Copy the **Client ID** and **Client secret**.

Internal works while Evolution24 is the only workspace on this Supabase project using Google
sign-in. If another company's build needs it too, switch the consent screen to External: the
database check still keeps everyone else out of Evolution24.

### 2. Supabase

1. **Authentication → Sign In / Providers → Google**: turn it on and paste the client ID and
   secret. (Or set `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`
   and run `supabase config push`: `config.toml` declares the provider and reads both from the
   environment. A config push without them set would switch Google off again.)
2. **Authentication → URL Configuration**: `https://field.evolution24.net/**` is already among the
   redirect URLs in `config.toml`; check it is there on the project.
3. Apply migration `0060_domain_signin.sql`. It claims `evolution24.net` for the Evolution24
   workspace (only if that workspace exists on the database it runs on). To check:

   ```sql
   select * from org_email_domains;
   ```

   To pause automatic joining without touching sign-in: `update org_email_domains set enabled =
   false where domain = 'evolution24.net';`. To have new people join as read-only viewers instead:
   `set role = 'viewer'`.

### 3. Try it

On a phone, open `https://field.evolution24.net/install`, install, open the app from its icon,
**Continue with Google**, pick an @evolution24.net account. You should land on Receipts with the
Timer tab there. In Team (office), the new person shows as crew.

## Installing the app

There is no app store step: it is a web app that installs from the browser.

- **iPhone / iPad (Safari, also Chrome):** Share → Add to Home Screen. A link opened inside the
  Gmail or Google app has to be opened in Safari first; the install page says so.
- **Android (Chrome, Samsung Internet):** the **Install the app** button, or browser menu ⋮ →
  Install app.
- **Windows / Mac (Chrome, Edge):** the install icon in the address bar, or the button in
  Settings. Safari on a Mac: File → Add to Dock.

Installed, it opens full screen under its own name and icon, with shortcuts on a long press
(Receipts, Timer, Timesheet) on Android and computers. The service worker (`public/sw.js`) keeps
the last app shell, so it opens with no signal; timers and receipts made offline wait in the
app's own queue and send when the signal is back. A new deploy shows up the next time the app is
opened with a connection.

Push notifications on iPhone only work in the installed app (Apple's rule), which is one more
reason to install it.

## Where the pieces are

| What | Where |
| --- | --- |
| Who joins, removals | `supabase/migrations/0060_domain_signin.sql` |
| Google button, password fallback, "not on the team" screen | `src/components/AuthGate.jsx` |
| Sign-in settings per brand (`signIn: { google, domain, password }`) | `src/brand/brands.js` |
| Install button, steps, `/install` page | `src/components/InstallApp.jsx`, `src/lib/install.js` |
| Offline start, notification name and icon | `public/sw.js` |
| Manifest (name, icons incl. Android's maskable one, shortcuts) | `brandManifest()` in `src/brand/brands.js`, baked by `vite.brand.js` |
