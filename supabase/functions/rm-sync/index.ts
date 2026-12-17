// ============================================================
// Edge Function: rm-sync — Rent Manager read-only pulls.
//   what: 'properties' (default) — Properties + Units
//         'gl'                   — the chart of accounts → gl_accounts
//         'bank'                 — the bank register (checks, card and ACH
//                                  lines) since a date → bank_transactions,
//                                  so receipts can be matched to them
// Server-side only: RM credentials live in Supabase secrets, never the
// browser (same trust model as getdek). Staff-only.
//
// Two paths:
//   • { "mock": true }  → runs the FULL pipeline (map → upsert → summary)
//     on realistic sample data. Fully testable today; also the partnership
//     /funding demo path — shows the integration working before RM grants
//     access.
//   • live              → authenticates to RM, discovers the location,
//     pulls Properties + Units, upserts with external_src='rm'.
//
// Conflict rule (locked): RM wins on properties/units. We upsert RM rows;
// we never push property/unit edits back to RM. Same for the register: RM's
// fields (date, amount, payee…) are refreshed on each pull, while what the
// office set in Round24 (receipt status, note, GL coding, the match) is kept.
//
// Secrets (set when RM access lands — see docs/RM-API-NOTES.md):
//   CALIPER_RM_USERNAME, CALIPER_RM_PASSWORD,
//   CALIPER_RM_BASE_URL (default https://evolution.api.rentmanager.com),
//   CALIPER_RM_LOCATION_ID (optional; auto-discovered if unset)
//   CALIPER_RM_BANK_RESOURCE (optional; the register resource to read,
//     default "Checks" — see docs/RECEIPTS.md: confirm the resource and its
//     field names in RM's API test client before relying on the live pull)
//   ALLOWED_ORIGINS (optional; extra browser origins, comma-separated, e.g.
//     https://field.evolution24.net — round24.app and localhost are built in)
// ============================================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

const RM_BASE = Deno.env.get('CALIPER_RM_BASE_URL') || 'https://evolution.api.rentmanager.com';
const RM_USER = Deno.env.get('CALIPER_RM_USERNAME');
const RM_PASS = Deno.env.get('CALIPER_RM_PASSWORD');
const RM_LOCATION = Deno.env.get('CALIPER_RM_LOCATION_ID');
const RM_BANK_RESOURCE = (Deno.env.get('CALIPER_RM_BANK_RESOURCE') || 'Checks').replace(/[^A-Za-z]/g, '');

// CORS: only the app's own origins, never '*'
const CORS_ORIGINS = [
  'https://round24.app', 'https://www.round24.app', 'http://localhost:5173', 'http://localhost:4173',
  ...(Deno.env.get('ALLOWED_ORIGINS') || '').split(',').map((s) => s.trim()).filter((s) => /^https:\/\/[a-z0-9.-]+$/i.test(s)),
];
const corsFor = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin && CORS_ORIGINS.includes(origin) ? origin : CORS_ORIGINS[0],
  'Vary': 'Origin',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
});
let CORS = corsFor(null);

Deno.serve(async (req) => {
  CORS = corsFor(req.headers.get('origin'));
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'unauthorized' }, 401);

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_ANON_KEY'),
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: uErr } = await supabase.auth.getUser();
    if (uErr || !user) return json({ error: 'unauthorized' }, 401);

    const { data: mem } = await supabase.from('memberships').select('org_id, role').limit(1).single();
    if (!mem) return json({ error: 'no org' }, 403);
    if (!['admin', 'manager'].includes(mem.role)) return json({ error: 'forbidden: staff only' }, 403);
    const orgId = mem.org_id;

    const body = await req.json().catch(() => ({}));
    const mock = body.mock === true;
    const what = ['gl', 'bank'].includes(body.what) ? body.what : 'properties';
    if (!mock && (!RM_USER || !RM_PASS)) {
      return json({ error: 'Rent Manager not configured. Set CALIPER_RM_* secrets, or call with {"mock":true} to preview the pipeline.' }, 400);
    }
    const admin = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
    if (what === 'gl') return json(await syncGl(admin, orgId, mock));
    if (what === 'bank') {
      const since = /^\d{4}-\d{2}-\d{2}$/.test(body.since || '') ? body.since : isoDaysAgo(60);
      return json(await syncBank(admin, orgId, mock, since));
    }

    let props: MappedProp[], units: MappedUnit[], location: string;
    if (mock) {
      ({ props, units } = mockData());
      location = 'SAMPLE';
    } else {
      ({ props, units, location } = await pullFromRM());
    }

    // upsert via service role (trusted server process; scoped to caller's org)
    const propIdByExt: Record<string, string> = {};
    let pCount = 0, uCount = 0;
    const errors: string[] = [];

    for (const p of props) {
      const { data, error } = await admin.from('properties').upsert({
        org_id: orgId, name: p.name, city: p.city, units: p.unitCount ?? 0,
        external_src: 'rm', external_id: String(p.externalId),
      }, { onConflict: 'org_id,external_src,external_id' }).select('id').single();
      if (error) errors.push(`property ${p.externalId}: ${error.message}`);
      else { propIdByExt[String(p.externalId)] = data.id; pCount++; }
    }
    for (const u of units) {
      const { error } = await admin.from('units').upsert({
        org_id: orgId, property_id: propIdByExt[String(u.propExternalId)] || null,
        name: u.name, beds: u.beds, baths: u.baths, status: u.status,
        external_src: 'rm', external_id: String(u.externalId),
      }, { onConflict: 'org_id,external_src,external_id' });
      if (error) errors.push(`unit ${u.externalId}: ${error.message}`);
      else uCount++;
    }

    const summary = { properties: pCount, units: uCount, location, mock, errors: errors.slice(0, 10), at: new Date().toISOString() };
    await admin.from('rm_connections').upsert({
      org_id: orgId, base_url: RM_BASE, status: mock ? 'preview' : 'active',
      rm_location_id: location, last_sync_at: summary.at, last_sync_summary: summary,
    }, { onConflict: 'org_id' });

    return json({ ok: true, ...summary });
  } catch (e) {
    return json({ error: String(e?.message || e) }, 500);
  }
});

// ---- chart of accounts ----------------------------------------------------
async function syncGl(admin: any, orgId: string, mock: boolean) {
  let rows: MappedGl[];
  if (mock) rows = mockGl();
  else {
    const { h } = await rmSession();
    rows = (await rmGetAll(`${RM_BASE}/GLAccounts`, h)).map(mapGl).filter((g) => g.externalId != null && g.name);
  }
  const errors: string[] = [];
  let n = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((g) => ({
      org_id: orgId, number: g.number, name: g.name, type: g.type, active: g.active,
      external_src: 'rm', external_id: String(g.externalId),
    }));
    const { error } = await admin.from('gl_accounts').upsert(chunk, { onConflict: 'org_id,external_src,external_id' });
    if (error) errors.push(error.message); else n += chunk.length;
  }
  return { ok: !errors.length, what: 'gl', glAccounts: n, mock, errors: errors.slice(0, 5), at: new Date().toISOString() };
}

// ---- the bank register --------------------------------------------------------
// Only money going out is kept (the lines a receipt belongs to). Voided lines
// are skipped. Upserting only RM's own fields leaves receipt_status, note and
// gl_account_id — the office's work — untouched on lines already here.
async function syncBank(admin: any, orgId: string, mock: boolean, since: string) {
  let lines: MappedTxn[];
  let resource = RM_BANK_RESOURCE;
  if (mock) { lines = mockBank(); resource = 'SAMPLE'; }
  else {
    const { h } = await rmSession();
    lines = (await rmGetSince(`${RM_BASE}/${RM_BANK_RESOURCE}`, h, since)).map(mapTxn);
  }
  const keep = lines.filter((t) => t.externalId != null && t.date && t.date >= since && t.amount > 0 && !t.void);
  const errors: string[] = [];
  let n = 0;
  for (let i = 0; i < keep.length; i += 200) {
    const chunk = keep.slice(i, i + 200).map((t) => ({
      org_id: orgId, source: 'rm', external_id: `${resource}:${t.externalId}`,
      bank_account: t.bankAccount, txn_date: t.date, amount: t.amount, payee: t.payee,
      memo: t.memo, reference: t.reference, txn_type: t.type, property_label: t.property,
    }));
    const { error } = await admin.from('bank_transactions').upsert(chunk, { onConflict: 'org_id,source,external_id' });
    if (error) errors.push(error.message); else n += chunk.length;
  }
  const summary = { ok: !errors.length, what: 'bank', resource, since, bankTxns: n, skipped: lines.length - keep.length, mock, errors: errors.slice(0, 5), at: new Date().toISOString() };
  await admin.from('rm_connections').upsert({
    org_id: orgId, base_url: RM_BASE, last_bank_sync_at: summary.at, last_bank_sync_summary: summary,
  }, { onConflict: 'org_id' });
  return summary;
}

// ---- live RM pull -------------------------------------------------------
// NOTE: RM's full resource field names live in the API Test Client
// (evolution.api.rentmanager.com, needs the API-enabled account). The
// mappers below use RM's conventional PascalCase fields with fallbacks;
// validate + tighten against real responses when access lands.
async function pullFromRM(): Promise<{ props: MappedProp[]; units: MappedUnit[]; location: string }> {
  const token = await rmAuth();
  let location = RM_LOCATION || '';
  if (!location) {
    // first call omits the location header so RM routes to first available
    const r = await fetch(`${RM_BASE}/Current/Locations`, { headers: rmHeaders(token) });
    if (!r.ok) throw new Error(`RM /Current/Locations ${r.status}: ${await r.text()}`);
    const locs = await r.json();
    location = String(locs?.[0]?.LocationID ?? '');
  }
  const h = rmHeaders(token, location);
  const props = (await rmGet(`${RM_BASE}/Properties`, h)).map(mapProperty).filter((p) => p.externalId != null);
  const units = (await rmGet(`${RM_BASE}/Units`, h)).map(mapUnit).filter((u) => u.externalId != null);
  return { props, units, location };
}

async function rmSession(): Promise<{ token: string; location: string; h: Record<string, string> }> {
  const token = await rmAuth();
  let location = RM_LOCATION || '';
  if (!location) {
    const r = await fetch(`${RM_BASE}/Current/Locations`, { headers: rmHeaders(token) });
    if (!r.ok) throw new Error(`RM /Current/Locations ${r.status}: ${await r.text()}`);
    location = String((await r.json())?.[0]?.LocationID ?? '');
  }
  return { token, location, h: rmHeaders(token, location) };
}

// RM pages with pagesize / pagenumber; read until a short page (capped)
async function rmGetAll(url: string, headers: Record<string, string>, extra = ''): Promise<any[]> {
  const out: any[] = [];
  const size = 1000;
  for (let page = 1; page <= 25; page++) {
    const sep = url.includes('?') ? '&' : '?';
    const rows = await rmGet(`${url}${sep}pagesize=${size}&pagenumber=${page}${extra}`, headers);
    out.push(...rows);
    if (rows.length < size) break;
  }
  return out;
}

// ask RM to filter by date; if it refuses the filter (field names differ by
// resource), read everything and filter here
async function rmGetSince(url: string, headers: Record<string, string>, since: string): Promise<any[]> {
  for (const field of ['CheckDate', 'TransactionDate', 'PostDate']) {
    try { return await rmGetAll(url, headers, `&filters=${field},ge,${since}`); }
    catch (e) { if (!/ 400:/.test(String((e as Error)?.message))) throw e; }
  }
  return rmGetAll(url, headers);
}

async function rmAuth(): Promise<string> {
  const r = await fetch(`${RM_BASE}/Authentication/AuthorizeUser`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ UserName: RM_USER, Password: RM_PASS }),
  });
  if (!r.ok) throw new Error(`RM auth ${r.status}: ${await r.text()}`);
  // RM returns the token as a bare (JSON-quoted) string
  return (await r.text()).replace(/^"|"$/g, '').trim();
}

async function rmGet(url: string, headers: Record<string, string>): Promise<any[]> {
  const r = await fetch(url, { headers });
  if (r.status === 204) return [];            // permission-scoped empty, not an error
  if (!r.ok) throw new Error(`RM GET ${url} ${r.status}: ${await r.text()}`);
  const data = await r.json();
  return Array.isArray(data) ? data : (data?.value ?? []);
}

function rmHeaders(token: string, location?: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json', 'x-rm12api-apitoken': token };
  if (location) h['x-rm12api-locationid'] = location;
  return h;
}

interface MappedProp { externalId: unknown; name: string; city: string | null; unitCount?: number; }
interface MappedUnit { externalId: unknown; propExternalId: unknown; name: string; beds: number | null; baths: number | null; status: string | null; }

function mapProperty(r: any): MappedProp {
  return {
    externalId: r.PropertyID ?? r.Id ?? r.propertyID,
    name: r.Name ?? r.ShortName ?? `Property ${r.PropertyID ?? ''}`.trim(),
    city: r.Addresses?.[0]?.City ?? r.PrimaryAddress?.City ?? r.City ?? null,
    unitCount: r.UnitCount ?? undefined,
  };
}
function mapUnit(r: any): MappedUnit {
  return {
    externalId: r.UnitID ?? r.Id,
    propExternalId: r.PropertyID ?? r.Property?.PropertyID,
    name: r.Name ?? r.UnitName ?? `Unit ${r.UnitID ?? ''}`.trim(),
    beds: numOrNull(r.Bedrooms ?? r.Beds),
    baths: numOrNull(r.Bathrooms ?? r.Baths),
    status: r.UnitStatus ?? r.Status ?? null,
  };
}
const numOrNull = (v: unknown) => (v == null || v === '' ? null : Number(v));

interface MappedGl { externalId: unknown; number: string | null; name: string; type: string | null; active: boolean; }
interface MappedTxn {
  externalId: unknown; date: string | null; amount: number; payee: string | null; memo: string | null;
  reference: string | null; bankAccount: string | null; type: string | null; property: string | null; void: boolean;
}
// field names follow RM's PascalCase conventions with fallbacks; confirm
// against a real response in the API test client (docs/RECEIPTS.md)
function mapGl(r: any): MappedGl {
  return {
    externalId: r.GLAccountID ?? r.ID ?? r.Id,
    number: r.Reference ?? r.AccountNumber ?? r.Number ?? null,
    name: r.Name ?? r.Description ?? '',
    type: r.GLAccountType ?? r.AccountType ?? r.Type ?? null,
    active: !(r.IsInactive === true || r.IsActive === false),
  };
}
function mapTxn(r: any): MappedTxn {
  const amt = Number(r.Amount ?? r.CheckAmount ?? r.TotalAmount ?? r.TransactionAmount ?? 0);
  return {
    externalId: r.CheckID ?? r.BankTransactionID ?? r.TransactionID ?? r.ID ?? r.Id,
    date: isoDate(r.CheckDate ?? r.TransactionDate ?? r.PostDate ?? r.Date),
    amount: Math.round(Math.abs(amt) * 100) / 100 * (r.IsDeposit === true || r.TransactionType === 'Deposit' ? -1 : 1),
    payee: r.PayeeName ?? r.Payee?.Name ?? r.VendorName ?? r.Vendor?.Name ?? r.PayTo ?? r.Name ?? null,
    memo: r.Memo ?? r.Comment ?? r.Description ?? null,
    reference: r.CheckNumber != null ? String(r.CheckNumber) : (r.Reference ?? r.ReferenceNumber ?? null),
    bankAccount: r.Bank?.Name ?? r.BankName ?? (r.BankID != null ? `Bank ${r.BankID}` : null),
    type: r.CheckType ?? r.TransactionType ?? r.PaymentMethod ?? (r.CheckNumber != null ? 'Check' : null),
    property: r.Property?.Name ?? r.PropertyName ?? null,
    void: r.IsVoid === true || r.IsVoided === true || r.VoidDate != null,
  };
}
const isoDate = (v: unknown) => { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? '')); return m ? m[1] : null; };
const isoDaysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

function mockGl(): MappedGl[] {
  return [
    ['6410', 'Repairs - General'], ['6420', 'Repairs - Plumbing'], ['6430', 'Repairs - Electrical'],
    ['6440', 'Repairs - HVAC'], ['6450', 'Turnover - Paint & Supplies'], ['6460', 'Appliances'],
    ['6510', 'Supplies - Cleaning'], ['6610', 'Vehicle - Fuel'], ['6710', 'Safety & Life Safety'], ['6910', 'Bank Charges'],
  ].map(([number, name], i) => ({ externalId: `RM-GL${i + 1}`, number, name, type: 'Expense', active: true }));
}
function mockBank(): MappedTxn[] {
  const d = (n: number) => isoDaysAgo(n);
  const T = (id: string, n: number, amount: number, payee: string, extra: Partial<MappedTxn> = {}): MappedTxn => ({
    externalId: id, date: d(n), amount, payee, memo: null, reference: null, bankAccount: 'Operating', type: 'Debit', property: null, void: false, ...extra,
  });
  return [
    T('S1', 1, 77.88, 'THE HOME DEPOT #1243', { memo: 'CARD 4471' }),
    T('S2', 3, 58.41, 'SUNOCO 0812', { memo: 'CARD 0932' }),
    T('S3', 6, 1250, 'Kowalski Mechanical LLC', { type: 'Check', reference: '1043' }),
    T('S4', 8, 23.95, 'ACE HARDWARE OF PITTSFORD', { memo: 'CARD 4471' }),
    T('S5', 9, 40, 'VOIDED CHECK', { type: 'Check', reference: '1040', void: true }),
  ];
}

// ---- sample data: mirrors the Evolution24 portfolio shape ---------------
function mockData(): { props: MappedProp[]; units: MappedUnit[] } {
  const props: MappedProp[] = [
    { externalId: 'RM-P1', name: '301 Central Ave', city: 'Rochester', unitCount: 14 },
    { externalId: 'RM-P2', name: '179-189 St Paul', city: 'Rochester', unitCount: 22 },
    { externalId: 'RM-P3', name: '379 Main St', city: 'Geneva', unitCount: 9 },
    { externalId: 'RM-P4', name: '561 S Main St', city: 'Geneva', unitCount: 12 },
  ];
  const units: MappedUnit[] = [];
  const layout: Record<string, string[]> = {
    'RM-P1': ['1A', '1B', '2A', '2B', '3C'],
    'RM-P2': ['3C', '4B', '5A', '5B'],
    'RM-P3': ['1', '2', '3'],
    'RM-P4': ['A', 'B', 'C', 'D'],
  };
  const statuses = ['occupied', 'occupied', 'vacant', 'notice'];
  let i = 0;
  for (const [pid, list] of Object.entries(layout)) {
    for (const name of list) {
      units.push({
        externalId: `RM-U${++i}`, propExternalId: pid, name,
        beds: (i % 3) + 1, baths: 1, status: statuses[i % statuses.length],
      });
    }
  }
  return { props, units };
}

function json(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
