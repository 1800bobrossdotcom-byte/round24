import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../components/AuthGate.jsx';
import { isConfigured, triggerRmSync, getRmConnection, countExternal, getTimecardConfig, setTimecardConfig, listPayLogs, setTimecardLink, pushTimecardsSince } from '../lib/backend/supabase.js';
import { IcBuilding, IcPlug, IcSync, IcPlay, IcCheck, IcTable } from '../components/ui.jsx';
import { localISO } from '../lib/dates.js';
import { BRAND } from '../brand/index.js';

// office-only. Rent Manager read-only sync: preview runs the full pipeline
// on sample data today; live sync activates when RM access lands.
export default function Integrations({ store }) {
  const { role, orgId } = useAuth();
  const isStaff = role === 'admin' || role === 'manager';
  const [conn, setConn] = useState(null);
  const [counts, setCounts] = useState({ properties: 0, units: 0 });
  const [busy, setBusy] = useState(null);   // 'live' | 'mock'
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  const refresh = useCallback(async () => {
    if (!isConfigured() || !orgId) return;
    try {
      const [c, p, u] = await Promise.all([
        getRmConnection(orgId),
        countExternal('properties', orgId), countExternal('units', orgId),
      ]);
      setConn(c); setCounts({ properties: p, units: u });
    } catch { /* tables may predate migration; leave zeros */ }
  }, [orgId]);
  useEffect(() => { refresh(); }, [refresh]);

  const sync = async (mock) => {
    setBusy(mock ? 'mock' : 'live'); setErr(null); setMsg(null);
    try {
      const r = await triggerRmSync({ mock });
      setMsg(`${mock ? 'Preview' : 'Sync'} complete — ${r.properties} properties, ${r.units} units from location ${r.location}.`);
      await refresh();
    } catch (e) { setErr(e.message); }
    finally { setBusy(null); }
  };

  if (!isStaff) return <div className="view-head"><h1>Integrations</h1><p>Office access only.</p></div>;

  const summary = conn?.last_sync_summary;
  return (
    <div>
      <div className="view-head">
        <h1>Integrations</h1>
        <p>Connect {BRAND.whiteLabel ? 'the app' : 'Round24'} to the systems you already run on</p>
      </div>

      {!isConfigured() && <div className="offline">◐ Connect Supabase to enable integrations.</div>}
      {err && <div className="offline" style={{ color: 'var(--danger)', borderColor: 'color-mix(in srgb, var(--danger) 20%, transparent)', background: 'color-mix(in srgb, var(--danger) 7%, transparent)' }}>{err}</div>}
      {msg && <div className="offline" style={{ color: 'var(--money)', borderColor: 'color-mix(in srgb, var(--money) 20%, transparent)', background: 'color-mix(in srgb, var(--money) 7%, transparent)' }}><IcCheck width={15} height={15} /> {msg}</div>}

      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
          <div style={{ color: 'var(--accent)' }}><IcBuilding width={24} height={24} /></div>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 16 }}>Rent Manager</div>
            <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>Accounting system of record · read-only property &amp; unit sync</div>
          </div>
          <span className="chip" style={{ color: conn?.status === 'active' ? 'var(--money)' : conn?.status === 'preview' ? 'var(--info)' : 'var(--text-faint)' }}>
            {conn?.status === 'active' ? 'connected' : conn?.status === 'preview' ? 'preview' : 'not connected'}
          </span>
        </div>

        <div className="grid g3" style={{ margin: '14px 0' }}>
          <div className="card" style={{ background: 'var(--surface-2)' }}><div className="stat"><span className="k">RM properties</span><span className="v mono sm">{counts.properties}</span></div></div>
          <div className="card" style={{ background: 'var(--surface-2)' }}><div className="stat"><span className="k">RM units</span><span className="v mono sm">{counts.units}</span></div></div>
          <div className="card" style={{ background: 'var(--surface-2)' }}><div className="stat"><span className="k">Last sync</span><span className="v mono sm" style={{ fontSize: 14 }}>{conn?.last_sync_at ? new Date(conn.last_sync_at).toLocaleString() : '—'}</span></div></div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn ghost" style={{ flex: 1, minWidth: 160 }} disabled={busy} onClick={() => sync(true)}>
            <IcPlay width={15} height={15} /> {busy === 'mock' ? 'Running…' : 'Preview with sample data'}
          </button>
          <button className="btn grad" style={{ flex: 1, minWidth: 160 }} disabled={busy} onClick={() => sync(false)}>
            <IcSync width={15} height={15} /> {busy === 'live' ? 'Syncing…' : 'Sync from Rent Manager'}
          </button>
        </div>

        {summary?.errors?.length > 0 && (
          <p className="note" style={{ color: 'var(--warn)' }}>{summary.errors.length} row(s) had issues — {summary.errors[0]}</p>
        )}

        <hr className="hr" />
        <p className="note" style={{ marginTop: 0 }}>
          <b style={{ color: 'var(--text-dim)' }}>How it works.</b> Preview runs the full pull → map → sync pipeline on
          sample data so you can see exactly what a live sync produces. Live sync activates once an API-enabled
          Rent Manager account is connected (credentials stay server-side, never in the browser). Conflict rule:
          Rent Manager is the source of truth for properties and units; {BRAND.whiteLabel ? 'this app' : 'Round24'} owns work orders and cost.
        </p>
        <p className="note" style={{ marginTop: 6 }}>
          Base URL <span className="mono">evolution.api.rentmanager.com</span> · read-only · one direction of truth per entity.
        </p>
      </div>

      <GoogleTimecards store={store} orgId={orgId} />

      <div className="card" style={{ marginTop: 'var(--gap)', opacity: .6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ color: 'var(--text-dim)' }}><IcPlug width={24} height={24} /></div>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 16 }}>Google SSO &amp; Calendar</div>
            <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>Sign-in and scheduling</div>
          </div>
          <span className="chip">planned</span>
        </div>
      </div>
    </div>
  );
}

// Google Sheets timecards: the field timer writes each person's hours into
// their pay log, through the workspace's own Apps Script (docs/TIMECARDS-SETUP.md).
// The script's token goes in here once and is never shown again: only the
// timecard-push function on the server reads it.
const nameKey = (s) => String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
function GoogleTimecards({ store, orgId }) {
  const { operators = [], timecardLinks = [], refreshTimecards } = store;
  const [cfg, setCfg] = useState(null);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [logs, setLogs] = useState(null);          // pay logs the script can see
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [since, setSince] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 14); return localISO(d); });

  const load = useCallback(async () => {
    if (!isConfigured() || !orgId) return;
    const c = await getTimecardConfig(orgId).catch(() => null);
    setCfg(c); setUrl(c?.url || '');
  }, [orgId]);
  useEffect(() => { load(); }, [load]);

  const run = async (what, fn) => {
    setBusy(what); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ kind: 'err', text: e.message || 'Something went wrong' }); }
    finally { setBusy(null); }
  };
  const save = () => run('save', async () => {
    await setTimecardConfig(orgId, { url: url.trim(), token: token.trim(), enabled: true });
    setToken(''); await load();
    setMsg({ kind: 'ok', text: url.trim() ? 'Saved. Next: Find pay logs, and choose each person’s.' : 'Google timecards turned off.' });
  });
  const toggle = () => run('save', async () => {
    await setTimecardConfig(orgId, { url: cfg.url, token: '', enabled: !cfg.enabled });
    await load();
  });
  const find = () => run('find', async () => {
    const r = await listPayLogs();
    if (r?.skipped) throw new Error(r.skipped);
    setLogs(r?.payLogs || []);
    setMsg({ kind: 'ok', text: `The script sees ${r?.payLogs?.length || 0} pay log${r?.payLogs?.length === 1 ? '' : 's'}.` });
  });
  const link = (operatorId, fileId) => run(`link:${operatorId}`, async () => {
    const f = fileId ? (logs || []).find((l) => l.fileId === fileId) : null;
    await setTimecardLink(orgId, operatorId, f ? { fileId: f.fileId, name: f.name } : null);
    await refreshTimecards?.();
  });
  // link everyone whose pay log names them (B5) exactly once
  const autoLink = () => run('auto', async () => {
    let n = 0;
    for (const o of operators) {
      if (timecardLinks.some((l) => l.operatorId === o.id)) continue;
      const hits = (logs || []).filter((l) => nameKey(l.person) && nameKey(l.person) === nameKey(o.name));
      if (hits.length === 1) { await setTimecardLink(orgId, o.id, { fileId: hits[0].fileId, name: hits[0].name }); n++; }
    }
    await refreshTimecards?.();
    setMsg({ kind: 'ok', text: n ? `Linked ${n} by name. Check the rest by hand.` : 'Nobody new to link by name.' });
  });
  const catchUp = () => run('catchup', async () => {
    const r = await pushTimecardsSince(since);
    if (r?.skipped) throw new Error(r.skipped);
    const ok = (r?.results || []).filter((x) => x.status === 'synced').length;
    const bad = (r?.results || []).filter((x) => x.status !== 'synced');
    await refreshTimecards?.();
    setMsg({ kind: bad.length ? 'err' : 'ok', text: `Sent ${ok} day${ok === 1 ? '' : 's'}${bad.length ? ` · ${bad.length} need attention: ${bad[0].message || 'error'}` : ''}${r?.unlinked?.length ? ` · ${r.unlinked.length} people have no pay log linked` : ''}.` });
  });

  const fileName = (id) => (logs || []).find((l) => l.fileId === id)?.name || timecardLinks.find((l) => l.fileId === id)?.fileName || id;
  const on = cfg?.url && cfg?.enabled;
  return (
    <div className="card" style={{ marginTop: 'var(--gap)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
        <div style={{ color: 'var(--accent)' }}><IcTable width={24} height={24} /></div>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>Google timecards</div>
          <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>Field timer hours → each person’s pay log in Google Sheets</div>
        </div>
        <span className="chip" style={{ color: on ? 'var(--money)' : 'var(--text-faint)' }}>{on ? 'on' : cfg?.url ? 'paused' : 'not set up'}</span>
      </div>
      {!isConfigured() ? <p className="note">Available once connected.</p> : (
        <>
          <p className="note" style={{ marginTop: 0 }}>
            When someone stops a timer (or fixes an entry on the timesheet), their whole day goes to their pay log: hours per property, in the day’s free slots.
            Hours typed into the sheet by hand are never touched. Set up the Apps Script once (docs/TIMECARDS-SETUP.md), then paste its address and token here.
          </p>
          <div className="grid g2" style={{ gap: 8 }}>
            <input style={inp} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://script.google.com/macros/s/…/exec" aria-label="Apps Script web app URL" />
            <input style={inp} value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off"
              placeholder={cfg?.hasToken ? 'Token saved — paste a new one to change it' : 'Connection token from the script'} aria-label="Connection token" />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <button className="btn grad sm" onClick={save} disabled={!!busy || (!url.trim() && !cfg?.url) || (url.trim() && !cfg?.hasToken && !token.trim())}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
            {cfg?.url && <button className="btn ghost sm" onClick={toggle} disabled={!!busy}>{cfg.enabled ? 'Pause' : 'Turn back on'}</button>}
            {on && <button className="btn ghost sm" onClick={find} disabled={!!busy}><IcSync width={13} height={13} /> {busy === 'find' ? 'Looking…' : 'Find pay logs'}</button>}
          </div>

          {on && (
            <>
              <hr className="hr" />
              <div className="field-label">Whose pay log is whose</div>
              {operators.length === 0 && <p className="note">No one has field work turned on yet (Team).</p>}
              {operators.map((o) => {
                const l = timecardLinks.find((x) => x.operatorId === o.id);
                return (
                  <div className="row" key={o.id}>
                    <div className="lead"><div className="t">{o.name}</div><div className="s">{l ? fileName(l.fileId) : 'not linked — their hours stay in the app only'}</div></div>
                    {logs ? (
                      <select style={{ ...inp, width: 'auto', maxWidth: 260, padding: 6 }} value={l?.fileId || ''} onChange={(e) => link(o.id, e.target.value)} disabled={busy === `link:${o.id}`} aria-label={`Pay log for ${o.name}`}>
                        <option value="">— no pay log —</option>
                        {logs.map((p) => <option key={p.fileId} value={p.fileId}>{p.person ? `${p.person}${p.role ? ` (${p.role})` : ''}` : p.name}</option>)}
                        {l && !logs.some((p) => p.fileId === l.fileId) && <option value={l.fileId}>{l.fileName || l.fileId}</option>}
                      </select>
                    ) : l ? <IcCheck width={15} height={15} style={{ color: 'var(--money)' }} /> : null}
                  </div>
                );
              })}
              {logs && <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={autoLink} disabled={!!busy}>Link by name</button>}
              <hr className="hr" />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className="note" style={{ margin: 0 }}>Send every linked person’s days since</span>
                <input type="date" value={since} onChange={(e) => setSince(e.target.value)} style={{ ...inp, width: 'auto', padding: 6 }} />
                <button className="btn ghost sm" onClick={catchUp} disabled={!!busy}>{busy === 'catchup' ? 'Sending…' : 'Catch up'}</button>
              </div>
            </>
          )}
          {msg && <p className="note" style={{ color: msg.kind === 'err' ? 'var(--danger)' : 'var(--money)' }}>{msg.text}</p>}
        </>
      )}
    </div>
  );
}
const inp = { width: '100%', background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)', fontSize: 13, padding: 9, borderRadius: 3 };
