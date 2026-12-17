// ============================================================
// Edge Function: timecard-push — timers → Google Sheets pay logs.
//
// A workspace that keeps its timecards (pay logs) in Google Sheets runs a
// small Apps Script web app beside them (Evolution24:
// evolution24.net/tools/pay-log/Timecards.gs). This function is the only
// thing that talks to it: the script's address and token live in
// timecard_config, which no browser can read (migration 0059).
//
// Requests (POST, from the signed-in app):
//   { days: [{ operatorId, date }] }   send these people's days. Each day goes
//        whole — every hour that person logged that date, summed per
//        property — so a re-send rewrites the same slots: safe to retry, and
//        an edit or a delete on the timesheet is carried over as well.
//        A tech may send only their own days; staff, anyone's in the workspace.
//   { since: 'YYYY-MM-DD' }            staff: every linked person's days since
//        then (the "catch up" button after setup or an outage)
//   { action: 'list' }                 staff: the pay logs the script can see,
//        to link each person to theirs
//
// Days for someone with no linked pay log are skipped (reported back as
// `unlinked`). The outcome of each day is kept in timecard_days, so the
// timesheet can show "on your timecard" or what went wrong.
//
// Secrets: none of its own (SUPABASE_URL, SUPABASE_ANON_KEY,
// SUPABASE_SERVICE_ROLE_KEY are provided). ALLOWED_ORIGINS: extra browser
// origins, comma-separated (e.g. https://field.evolution24.net).
// ============================================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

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

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 400;          // per request
const PER_CALL = 40;           // days per call to the script (Apps Script runs up to 6 minutes)

Deno.serve(async (req) => {
  CORS = corsFor(req.headers.get('origin'));
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'unauthorized' }, 401);
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: uErr } = await supabase.auth.getUser();
    if (uErr || !user) return json({ error: 'unauthorized' }, 401);
    const { data: mem } = await supabase.from('memberships').select('org_id, role').limit(1).single();
    if (!mem) return json({ error: 'no org' }, 403);
    const orgId: string = mem.org_id;
    const staff = ['admin', 'manager'].includes(mem.role);

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: cfg } = await admin.from('timecard_config').select('url, token, enabled').eq('org_id', orgId).maybeSingle();
    if (!cfg || !cfg.enabled || !cfg.url || !cfg.token) return json({ ok: true, skipped: 'Google timecards are not set up for this workspace.' });

    const body = await req.json().catch(() => ({}));

    if (body.action === 'list') {
      if (!staff) return json({ error: 'forbidden: staff only' }, 403);
      const r = await callScript(cfg, { action: 'list' });
      return json({ ok: true, payLogs: Array.isArray(r.payLogs) ? r.payLogs : [] });
    }

    // ---- which (person, day) pairs ----
    const { data: ops } = await admin.from('operators').select('id, user_id').eq('org_id', orgId);
    const orgOps = new Set((ops || []).map((o: any) => o.id));
    const mine = new Set((ops || []).filter((o: any) => o.user_id === user.id).map((o: any) => o.id));
    let pairs: Array<{ operatorId: string; date: string }> = [];
    if (body.since) {
      if (!staff) return json({ error: 'forbidden: staff only' }, 403);
      if (!ISO.test(body.since)) return json({ error: 'since must be YYYY-MM-DD' }, 400);
      const { data: rows, error } = await admin.from('timers').select('operator_id, work_date')
        .eq('org_id', orgId).gte('work_date', body.since).limit(20000);
      if (error) throw error;
      pairs = uniquePairs((rows || []).map((r: any) => ({ operatorId: r.operator_id, date: r.work_date })));
      // days whose entries were all deleted since the last push still need clearing
      const { data: had } = await admin.from('timecard_days').select('operator_id, work_date')
        .eq('org_id', orgId).gte('work_date', body.since);
      pairs = uniquePairs([...pairs, ...(had || []).map((r: any) => ({ operatorId: r.operator_id, date: r.work_date }))]);
    } else if (Array.isArray(body.days)) {
      pairs = uniquePairs(body.days.filter((d: any) => d && typeof d.operatorId === 'string' && ISO.test(d.date || '')));
    } else return json({ error: 'nothing to send' }, 400);

    const allowed = pairs.filter((p) => orgOps.has(p.operatorId) && (staff || mine.has(p.operatorId)));
    const refused = pairs.length - allowed.length;
    if (allowed.length > MAX_DAYS) return json({ error: `Too many days at once (${allowed.length}); choose a later "since" date.` }, 400);
    if (!allowed.length) return json({ ok: true, results: [], unlinked: [], refused });

    // ---- whose pay log ----
    const opIds = [...new Set(allowed.map((p) => p.operatorId))];
    const { data: links } = await admin.from('timecard_links').select('operator_id, file_id').eq('org_id', orgId).in('operator_id', opIds);
    const fileOf = new Map((links || []).map((l: any) => [l.operator_id, l.file_id]));
    const linked = allowed.filter((p) => fileOf.has(p.operatorId));
    const unlinked = [...new Set(allowed.filter((p) => !fileOf.has(p.operatorId)).map((p) => p.operatorId))];
    if (!linked.length) return json({ ok: true, results: [], unlinked, refused });

    // ---- the hours: each day whole, summed per property ----
    const dates = [...new Set(linked.map((p) => p.date))];
    const { data: timers, error: tErr } = await admin.from('timers')
      .select('operator_id, work_date, property_label, duration_hrs, note, issue')
      .eq('org_id', orgId).in('operator_id', [...new Set(linked.map((p) => p.operatorId))]).in('work_date', dates).limit(20000);
    if (tErr) throw tErr;
    const days = linked.map((p) => ({ ...p, fileId: fileOf.get(p.operatorId) as string, lines: linesFor(timers || [], p) }));

    // ---- to the script, in batches ----
    const results: any[] = [];
    for (let i = 0; i < days.length; i += PER_CALL) {
      const batch = days.slice(i, i + PER_CALL);
      let out: any[] = [];
      try {
        const r = await callScript(cfg, { action: 'push', days: batch.map((d) => ({ fileId: d.fileId, date: d.date, lines: d.lines })) });
        out = Array.isArray(r.results) ? r.results : [];
      } catch (e) {
        out = batch.map(() => ({ status: 'error', message: String((e as Error)?.message || e).slice(0, 300) }));
      }
      batch.forEach((d, j) => {
        const o = out[j] || { status: 'error', message: 'No answer for this day from the pay-log script.' };
        results.push({
          operatorId: d.operatorId, date: d.date, status: o.status === 'synced' ? 'synced' : 'error',
          message: o.message || null, hours: round2(d.lines.reduce((a, l) => a + l.hours, 0)),
        });
      });
    }
    const now = new Date().toISOString();
    const { error: wErr } = await admin.from('timecard_days').upsert(results.map((r) => ({
      operator_id: r.operatorId, work_date: r.date, org_id: orgId, status: r.status,
      message: r.message, hours: r.hours, synced_at: now,
    })), { onConflict: 'operator_id,work_date' });
    if (wErr) console.error('timecard_days', wErr.message);
    return json({ ok: true, results, unlinked, refused });
  } catch (e) {
    console.error('timecard-push', e);
    return json({ error: String((e as Error)?.message || e).slice(0, 300) }, 500);
  }
});

function uniquePairs(list: Array<{ operatorId: string; date: string }>) {
  const seen = new Set<string>();
  return list.filter((p) => { const k = `${p.operatorId}|${p.date}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// one person's day: hours per property label, with the day's notes
function linesFor(timers: any[], p: { operatorId: string; date: string }) {
  const by = new Map<string, { property: string; hours: number; notes: string[] }>();
  for (const t of timers) {
    if (t.operator_id !== p.operatorId || t.work_date !== p.date) continue;
    const h = Number(t.duration_hrs) || 0;
    if (h <= 0) continue;
    const property = String(t.property_label || '').trim();
    const k = property.toLowerCase();
    if (!by.has(k)) by.set(k, { property, hours: 0, notes: [] });
    const line = by.get(k)!;
    line.hours += h;
    const note = String(t.note || t.issue || '').trim();
    if (note && !line.notes.includes(note)) line.notes.push(note);
  }
  return [...by.values()]
    .map((l) => ({ property: l.property, hours: round2(l.hours), note: l.notes.join('; ').slice(0, 300) }))
    .sort((a, b) => b.hours - a.hours);
}

// Apps Script web apps answer a POST with a redirect to the result; fetch
// follows it (as a GET, which is what Google expects).
async function callScript(cfg: { url: string; token: string }, payload: Record<string, unknown>) {
  if (!/^https:\/\/script\.google\.com\//.test(cfg.url)) throw new Error('The pay-log script address is not an Apps Script web app.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120_000);
  try {
    const r = await fetch(cfg.url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: cfg.token, ...payload }), redirect: 'follow', signal: ctrl.signal,
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`The pay-log script answered ${r.status}.`);
    let data: any;
    try { data = JSON.parse(text); }
    catch { throw new Error('The pay-log script did not answer with data: is it deployed as a web app with access for Anyone?'); }
    if (data.error) throw new Error(`Pay-log script: ${data.error}`);
    return data;
  } finally { clearTimeout(timer); }
}

function json(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
