// ============================================================
// White-label brands. Plain data, no browser or Vite APIs, so vite.config.js
// can read it at build time (title, icons, manifest) and the app at run time
// (logo, colours, type, menu, login). See docs/WHITELABEL.md.
//
// A brand is a skin and a menu over the same Round24 engine and the same
// Supabase backend: who sees what is still decided by the workspace (org) a
// person belongs to and their role there, enforced by RLS.
//
// Choosing the brand (first match wins):
//   1. VITE_BRAND at build time (one Vercel project per brand: the clean way,
//      because the install icon, name and manifest are baked into the HTML)
//   2. the hostname, against each brand's `hosts`
//   3. ?brand=<id> in the address, remembered on that device (for previews)
//   4. round24
// ============================================================

export const BRANDS = {
  round24: {
    id: 'round24',
    whiteLabel: false,
    appName: 'Round24',
    shortName: 'Round24',
    company: 'Round24',
    title: 'Round24 — property ops, around the clock',
    tagline: 'around the clock',
    hosts: ['round24.app', 'www.round24.app'],
    defaultTheme: 'dark',
    themeColor: { light: '#f2f2f2', dark: '#050505' },
  },

  evolution24: {
    id: 'evolution24',
    whiteLabel: true,
    appName: 'Evolution24 Field',
    shortName: 'E24 Field',
    company: 'Evolution24 Properties',
    title: 'Evolution24 Field — receipts, hours and work orders',
    description: 'Evolution24 Properties’ field app: snap receipts, log hours to your timecard, and work your orders.',
    tagline: 'Receipts, hours and work orders, from the field.',
    loginNote: 'Trouble signing in? Ask the Evolution24 office.',
    hosts: ['field.evolution24.net'],
    // the team signs in with their Google Workspace account; anyone on the
    // domain joins as crew (0060_domain_signin.sql). Office people who aren't
    // on Google can still use a password, one tap away.
    signIn: { google: true, domain: 'evolution24.net', password: 'secondary' },
    // the workspace this brand is for; a person signed in to another one sees
    // a plain notice instead of someone else's skin (see App.jsx)
    orgId: '10233d8a-0d9b-4f7d-9df7-65ef915c36f3',
    logo: { light: '/brands/evolution24/logo-on-light.svg', dark: '/brands/evolution24/logo-on-dark.svg' },
    mark: '/brands/evolution24/favicon.svg',
    icons: {
      favicon: '/brands/evolution24/favicon.svg',
      apple: '/brands/evolution24/apple-touch-icon.png',
      icon192: '/brands/evolution24/icon-192.png',
      icon512: '/brands/evolution24/icon-512.png',
      maskable: '/brands/evolution24/icon-maskable-512.png',   // art inside Android's safe circle
    },
    // long-press the home-screen icon (Android, desktop): straight to a tab
    shortcuts: [
      { name: 'Receipts', url: '/#pur' },
      { name: 'Timer', url: '/#field' },
      { name: 'Timesheet', url: '/#timesheet' },
    ],
    poweredBy: true,
    defaultTheme: 'light',
    themeColor: { light: '#f4f1ea', dark: '#151613' },
    fonts: [
      { family: 'Manrope', weight: '200 800', src: '/brands/evolution24/fonts/manrope-latin.woff2',
        range: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' },
      { family: 'Manrope', weight: '200 800', src: '/brands/evolution24/fonts/manrope-latin-ext.woff2',
        range: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1E00-1E9F, U+20A0-20AB, U+20AD-20C0, U+2C60-2C7F, U+A720-A7FF' },
    ],
    // evolution24.net's palette: paper, ink, tan and the bronze accent
    tokens: {
      common: {
        '--font': "'Manrope', system-ui, -apple-system, 'Segoe UI', sans-serif",
        '--font-cond': "'Manrope', system-ui, -apple-system, 'Segoe UI', sans-serif",
        '--mono': "'Manrope', system-ui, -apple-system, 'Segoe UI', sans-serif",
        '--r-sm': '3px', '--r': '4px', '--r-lg': '6px',
      },
      light: {
        '--bg': '#f4f1ea', '--surface': '#fbf9f5', '--surface-2': '#efebe2', '--surface-3': '#e4ded0',
        '--line': '#d8d3c6', '--line-soft': '#e7e2d6', '--line-strong': '#a9a79b',
        '--text': '#1b1c19', '--text-dim': '#5c5d55', '--text-faint': '#85847a',
        '--accent': '#8a6232', '--accent-2': '#b88d5a', '--ink-on-accent': '#fbf9f5',
        '--grad': 'linear-gradient(100deg, #151613 0%, #2a2c27 100%)',
        '--grad-soft': 'linear-gradient(100deg, #8a623214, #8a623208)',
        '--money': '#3f6f47', '--money-dim': '#3f6f4714', '--warn': '#9a5f1f', '--danger': '#a8352c', '--info': '#3f6680',
        '--strip-bg': '#151613',
      },
      dark: {
        '--bg': '#151613', '--surface': '#1e201c', '--surface-2': '#22241f', '--surface-3': '#2a2c27',
        '--line': '#34362f', '--line-soft': '#272922', '--line-strong': '#55574d',
        '--text': '#eeeadf', '--text-dim': '#a9a79b', '--text-faint': '#7c7a70',
        '--accent': '#debb92', '--accent-2': '#b88d5a', '--ink-on-accent': '#151613',
        '--grad': 'linear-gradient(100deg, #debb92 0%, #b88d5a 100%)',
        '--grad-soft': 'linear-gradient(100deg, #debb9214, #debb9208)',
        '--money': '#8fc49a', '--money-dim': '#8fc49a14', '--warn': '#e3b06b', '--danger': '#e8857a', '--info': '#9fb8c8',
        '--strip-bg': '#151613',
      },
    },
    // Round24's night-mode texture (grid + scanline) is its own signature
    plainSurface: true,
    // a field app: the tools for the crew and the office that runs them, not
    // the leasing / P&L / commercial side of Round24
    nav: {
      include: ['pur', 'reconcile', 'field', 'timesheet', 'wo', 'maint', 'turns', 'inspections', 'requests', 'chat',
        'cal', 'dash', 'today', 'props', 'vendors', 'team', 'access', 'integrations', 'docs', 'settings'],
      order: {
        crew: ['pur', 'field', 'timesheet', 'wo', 'chat'],
        office: ['reconcile', 'pur', 'wo', 'timesheet', 'dash', 'today'],
      },
      labels: { pur: 'Receipts', field: 'Timer', wo: 'Orders' },
    },
  },
};

export const DEFAULT_BRAND = 'round24';

// pure: which brand, given what the environment says
export function pickBrandId({ envBrand, hostname, queryBrand, storedBrand } = {}) {
  const ok = (id) => (id && Object.prototype.hasOwnProperty.call(BRANDS, id) ? id : null);
  if (ok(envBrand)) return envBrand;
  const host = String(hostname || '').toLowerCase();
  const byHost = Object.values(BRANDS).find((b) => (b.hosts || []).includes(host));
  if (byHost) return byHost.id;
  return ok(queryBrand) || ok(storedBrand) || DEFAULT_BRAND;
}

// pure: the menu a brand shows, from the tabs a role is allowed
export function brandTabs(brand, tabs, { crew = false } = {}) {
  const nav = brand?.nav;
  if (!nav) return tabs;
  let out = nav.include ? tabs.filter((t) => nav.include.includes(t.id)) : tabs.slice();
  if (!out.length) out = tabs.filter((t) => t.id === 'settings');
  const order = (crew ? nav.order?.crew : nav.order?.office) || [];
  const rank = (id) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
  out = out.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t.id) - rank(b.t.id) || a.i - b.i).map((x) => x.t);
  return out.map((t) => (nav.labels?.[t.id] ? { ...t, label: nav.labels[t.id] } : t));
}

// pure: the web app manifest for a brand
export function brandManifest(brand) {
  const b = brand || BRANDS[DEFAULT_BRAND];
  if (!b.whiteLabel) return null;
  return {
    name: b.appName, short_name: b.shortName, description: b.description || b.tagline,
    id: '/', start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait',
    background_color: b.themeColor[b.defaultTheme] || b.themeColor.dark,
    theme_color: b.themeColor[b.defaultTheme] || b.themeColor.dark,
    icons: [
      { src: b.icons.icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: b.icons.icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      ...(b.icons.maskable ? [{ src: b.icons.maskable, sizes: '512x512', type: 'image/png', purpose: 'maskable' }] : []),
    ],
    ...(b.shortcuts?.length ? { shortcuts: b.shortcuts.map((x) => ({ name: x.name, short_name: x.short_name || x.name, url: x.url })) } : {}),
  };
}
