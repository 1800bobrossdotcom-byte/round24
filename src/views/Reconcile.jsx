import { useMemo, useState, useRef } from 'react';
import { fmtMoneyC } from '../lib/rollups.js';
import { isConfigured, triggerRmSync } from '../lib/backend/supabase.js';
import { IcCheck, IcX, IcImport, IcUpload, IcSync, IcCreditCard, IcTable, IcDoc, IcReceipt } from '../components/ui.jsx';
import ConfirmButton from '../components/ConfirmButton.jsx';
import {
  suggestMatches, candidatesFor, scoreMatch, missingReceipts, filterReceipts, monthlyReport,
  parseBankRegister, paymentLabel, PAYMENT_METHODS, duplicateIdSet, matchPropertyLabel, monthOf, parseGlList,
} from '../lib/expenses.js';
import { exportExpenseReportXlsx, exportReceiptsXlsx, exportExpenseReportPdf } from '../lib/exportDocs.js';
import { openReceipt } from '../lib/receiptFile.js';
import { localISO } from '../lib/dates.js';
import { BRAND } from '../brand/index.js';

// ============================================================
// Reconcile — the office side of receipts.
//
// Rent Manager stays the books: Bank Sync already put every debit-card,
// check and ACH line in its bank register. What the register lacks is the
// receipt (RM takes attachments on credit-card lines, not debit). So here the
// office pins each receipt the crew sent in to the register line it belongs
// to, chases the lines that still have none, and closes the month with a
// report by property and GL account — without ever creating a second expense.
// ============================================================

const TABS = [
  { id: 'match', label: 'To match' },
  { id: 'missing', label: 'Missing receipts' },
  { id: 'all', label: 'All receipts' },
  { id: 'report', label: 'Monthly report' },
  { id: 'setup', label: 'Bank register & GL' },
];

const fmtDate = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—');
const glText = (g) => (g ? [g.number, g.name].filter(Boolean).join(' · ') : '');
const inputCss = { width: '100%', background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)', fontSize: 13, padding: 8, borderRadius: 3 };

// a CSV or Excel file → rows (arrays), as parseBankRegister wants them
async function readSheetRows(file) {
  const XLSX = await import('xlsx');
  const isText = /\.(csv|txt|tsv)$/i.test(file.name) || /^text\//.test(file.type);
  const wb = isText
    ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer());
  // the first sheet that has a usable header wins (some exports lead with a cover sheet)
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: false, defval: '' });
    if (!parseBankRegister(rows).error) return rows;
  }
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, blankrows: false, defval: '' });
}

export default function Reconcile({ store }) {
  const {
    purchases = [], bankTxns = [], glAccounts = [], properties = [], expBackend, registerLoading,
    matchReceipt, updatePurchaseFields, meta,
  } = store;
  const [tab, setTab] = useState('match');
  const today = localISO(new Date());

  const glById = useMemo(() => new Map(glAccounts.map((g) => [g.id, g])), [glAccounts]);
  const txnById = useMemo(() => new Map(bankTxns.map((t) => [t.id, t])), [bankTxns]);
  const suggestions = useMemo(() => suggestMatches(purchases, bankTxns), [purchases, bankTxns]);
  // a line with a suggested receipt waiting in "To match" isn't missing one
  const suggestedTxn = useMemo(() => new Set(suggestions.map((s) => s.txnId)), [suggestions]);
  const missing = useMemo(() => missingReceipts(bankTxns, purchases, { today, graceDays: 0 }).filter((t) => !suggestedTxn.has(t.id)), [bankTxns, purchases, today, suggestedTxn]);
  const dupIds = useMemo(() => duplicateIdSet(purchases), [purchases]);
  const unmatched = purchases.filter((p) => !p.bankTxnId && p.status !== 'rejected' && p.paymentMethod !== 'cash');
  const overdue = missing.filter((t) => t.ageDays >= 3);
  const sure = suggestions.filter((s) => s.sure);

  return (
    <div>
      <div className="view-head">
        <h1>Reconcile</h1>
        <p>Pin every receipt to its line in the Rent Manager bank register, chase the lines without one, close the month.</p>
      </div>

      {expBackend === 'unmigrated' && (
        <div className="offline">◐ The receipts-reconciliation tables aren’t in the database yet (migration 0058). Receipts still save; matching starts once it’s applied.</div>
      )}
      {!isConfigured() && (
        <div className="offline">◐ Demo data — the register lines below are samples. Connected, they come from your Rent Manager bank register.</div>
      )}

      <div className="rr-kpis">
        <button type="button" className={'kpi-c clk' + (tab === 'match' ? ' on' : '')} onClick={() => setTab('match')}>
          <span className="v mono">{unmatched.length}</span><span className="k">receipts to match</span>
        </button>
        <button type="button" className={'kpi-c clk' + (tab === 'match' ? ' on' : '')} onClick={() => setTab('match')}>
          <span className="v mono money">{sure.length}</span><span className="k">sure matches</span>
        </button>
        <button type="button" className={'kpi-c clk' + (tab === 'missing' ? ' on' : '')} onClick={() => setTab('missing')}>
          <span className="v mono">{missing.length}</span><span className="k">lines missing a receipt</span>
        </button>
        <button type="button" className={'kpi-c clk' + (tab === 'missing' ? ' on' : '')} onClick={() => setTab('missing')}>
          <span className="v mono">{fmtMoneyC(missing.reduce((a, t) => a + (Number(t.amount) || 0), 0))}</span><span className="k">unsupported spend</span>
        </button>
        <button type="button" className={'kpi-c clk' + (tab === 'missing' ? ' on' : '')} onClick={() => setTab('missing')}>
          <span className="v mono" style={{ color: overdue.length ? 'var(--warn)' : undefined }}>{overdue.length}</span><span className="k">over 3 days old</span>
        </button>
        <button type="button" className={'kpi-c clk' + (tab === 'all' ? ' on' : '')} onClick={() => setTab('all')}>
          <span className="v mono" style={{ color: dupIds.size ? 'var(--warn)' : undefined }}>{dupIds.size}</span><span className="k">possible duplicates</span>
        </button>
      </div>

      <div className="rc-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={'fchip' + (tab === t.id ? ' on' : '')} onClick={() => setTab(t.id)}>
            {t.label}
            {t.id === 'match' && unmatched.length > 0 && <span className="n">{unmatched.length}</span>}
            {t.id === 'missing' && missing.length > 0 && <span className="n">{missing.length}</span>}
          </button>
        ))}
        {registerLoading && <span className="note" style={{ margin: 0, alignSelf: 'center' }}>◐ loading register…</span>}
      </div>

      {tab === 'match' && (
        <MatchTab store={store} suggestions={suggestions} unmatched={unmatched} txnById={txnById} glById={glById} goSetup={() => setTab('setup')} />
      )}
      {tab === 'missing' && <MissingTab store={store} missing={missing} today={today} />}
      {tab === 'all' && <AllTab purchases={purchases} properties={properties} glAccounts={glAccounts} glById={glById} txnById={txnById} dupIds={dupIds} updatePurchaseFields={updatePurchaseFields} matchReceipt={matchReceipt} meta={meta} />}
      {tab === 'report' && <ReportTab purchases={purchases} bankTxns={bankTxns} glAccounts={glAccounts} glById={glById} today={today} meta={meta} />}
      {tab === 'setup' && <SetupTab store={store} />}
    </div>
  );
}

// ---- receipt + register line, side by side ---------------------------------
function ReceiptSide({ p, glById }) {
  const gl = glById.get(p.glAccountId);
  return (
    <div className="rc-side">
      <div className="t">{p.vendor || 'Receipt'} · <span className="mono money">{fmtMoneyC(Number(p.amount) || 0)}</span></div>
      <div className="s">
        {[fmtDate(p.date || p.createdAt), p.propLabel, gl && (gl.number || gl.name), p.paymentMethod && `${paymentLabel(p.paymentMethod)}${p.cardLast4 ? ` ••${p.cardLast4}` : ''}`, p.submittedBy && `by ${p.submittedBy}`].filter(Boolean).join(' · ')}
        {p.receiptPath && <> · <a style={{ color: 'var(--info)', cursor: 'pointer' }} onClick={() => openReceipt(p).catch(() => {})}>view</a></>}
      </div>
    </div>
  );
}
function TxnSide({ t }) {
  return (
    <div className="rc-side">
      <div className="t">{t.payee || t.memo || 'Bank line'} · <span className="mono">{fmtMoneyC(Number(t.amount) || 0)}</span></div>
      <div className="s">{[fmtDate(t.date), t.bankAccount, t.memo && t.memo !== t.payee ? t.memo : null, t.reference && `#${t.reference}`, t.txnType].filter(Boolean).join(' · ')}</div>
    </div>
  );
}

function MatchTab({ store, suggestions, unmatched, txnById, glById, goSetup }) {
  const { purchases, bankTxns, matchReceipt } = store;
  const [hidden, setHidden] = useState(() => new Set());   // suggestions skipped this visit
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(null);             // receipt id with its picker open
  const [showMatched, setShowMatched] = useState(false);
  const [err, setErr] = useState(null);
  const pById = useMemo(() => new Map(purchases.map((p) => [p.id, p])), [purchases]);
  const visible = suggestions.filter((s) => !hidden.has(`${s.receiptId}:${s.txnId}`));
  const sure = visible.filter((s) => s.sure);
  const suggested = new Set(visible.map((s) => s.receiptId));
  const rest = unmatched.filter((p) => !suggested.has(p.id));
  const matched = purchases.filter((p) => p.bankTxnId).sort((a, b) => String(b.matchedAt || '').localeCompare(String(a.matchedAt || '')));

  const accept = async (s) => {
    setErr(null);
    const r = await matchReceipt(s.receiptId, s.txnId);
    if (r && r.ok === false) setErr(r.error || 'Could not save the match');
  };
  const acceptAllSure = async () => {
    setBusy(true); setErr(null);
    try { for (const s of sure) { const r = await matchReceipt(s.receiptId, s.txnId); if (r && r.ok === false) { setErr(r.error || 'Some matches did not save'); break; } } }
    finally { setBusy(false); }
  };

  if (!bankTxns.length) {
    return (
      <div className="card">
        <span className="field-label">No bank register yet</span>
        <p className="note">Bring in the bank register first — a CSV or Excel export of the Rent Manager bank register (or the bank’s own download), or pull it from Rent Manager. Then every receipt is matched to its line here.</p>
        <button className="btn grad" onClick={goSetup}><IcUpload width={14} height={14} /> Import the bank register</button>
      </div>
    );
  }

  return (
    <>
      {err && <p className="note" style={{ color: 'var(--danger)' }}>{err}</p>}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
          <span className="field-label" style={{ margin: 0, flex: 1 }}>Suggested matches ({visible.length})</span>
          {sure.length > 0 && (
            <button className="btn grad sm" onClick={acceptAllSure} disabled={busy}>
              <IcCheck width={13} height={13} /> {busy ? 'Matching…' : `Match all sure (${sure.length})`}
            </button>
          )}
        </div>
        {visible.length === 0 && <p className="note">Nothing to suggest — every receipt with a bank line nearby is matched.</p>}
        {visible.map((s) => {
          const p = pById.get(s.receiptId), t = txnById.get(s.txnId);
          if (!p || !t) return null;
          return (
            <div className="rc-pair" key={`${s.receiptId}:${s.txnId}`}>
              <ReceiptSide p={p} glById={glById} />
              <span className="rc-link" aria-hidden>→</span>
              <TxnSide t={t} />
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'flex-end' }}>
                <span className={'rc-conf ' + s.confidence}>{s.score}%{s.sure ? ' · sure' : ''}</span>
                <button className="btn ghost sm icon-btn" style={{ color: 'var(--money)' }} onClick={() => accept(s)} aria-label="Match" title="Match"><IcCheck width={15} height={15} /></button>
                <button className="btn ghost sm icon-btn" style={{ color: 'var(--text-faint)' }} onClick={() => setHidden((h) => new Set(h).add(`${s.receiptId}:${s.txnId}`))} aria-label="Not this one" title="Not this one"><IcX width={15} height={15} /></button>
              </div>
              <div className="rc-why">{s.reasons.join(' · ')}</div>
            </div>
          );
        })}
      </div>

      <div className="card" style={{ marginTop: 'var(--gap)' }}>
        <span className="field-label">Receipts with no bank line yet ({rest.length})</span>
        {rest.length === 0 && <p className="note">None.</p>}
        {rest.map((p) => (
          <div key={p.id} className="pur-item">
            <div className="row">
              <ReceiptSide p={p} glById={glById} />
              <button className="btn ghost sm" onClick={() => setPicking(picking === p.id ? null : p.id)}>{picking === p.id ? 'Close' : 'Find its line'}</button>
            </div>
            {picking === p.id && (
              <LinePicker receipt={p} txns={bankTxns} purchases={purchases} onPick={async (t) => { await matchReceipt(p.id, t.id); setPicking(null); }} />
            )}
          </div>
        ))}
        <p className="note" style={{ marginTop: 8 }}>A receipt with no line yet is usually still posting (debit cards take 1–3 days), or was paid from a card whose account isn’t imported. Cash receipts never reach the register and are left out here.</p>
      </div>

      <div className="card" style={{ marginTop: 'var(--gap)' }}>
        <button className="btn ghost sm" onClick={() => setShowMatched((v) => !v)}>{showMatched ? 'Hide' : 'Show'} matched ({matched.length})</button>
        {showMatched && matched.slice(0, 100).map((p) => {
          const t = txnById.get(p.bankTxnId);
          return (
            <div className="rc-pair" key={p.id}>
              <ReceiptSide p={p} glById={glById} />
              <span className="rc-link" aria-hidden>=</span>
              {t ? <TxnSide t={t} /> : <div className="rc-side"><div className="s">Line no longer in the register</div></div>}
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <ConfirmButton label="Unmatch?" onConfirm={() => matchReceipt(p.id, null)}>Unmatch</ConfirmButton>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

// candidate register lines for one receipt (closest first); a wider window when nothing scores
function LinePicker({ receipt, txns, purchases, onPick }) {
  const [q, setQ] = useState('');
  const cands = candidatesFor(receipt, txns, purchases, { limit: 8 });
  const taken = new Set(purchases.filter((p) => p.id !== receipt.id).map((p) => p.bankTxnId).filter(Boolean));
  const search = q.trim().toLowerCase();
  const searched = search
    ? txns.filter((t) => !taken.has(t.id) && [t.payee, t.memo, t.reference, Number(t.amount).toFixed(2), t.date].join(' ').toLowerCase().includes(search)).slice(0, 12)
    : [];
  return (
    <div className="rc-picker">
      {cands.length === 0 && !search && <p className="note" style={{ margin: '0 0 6px' }}>No open line within the amount and date window. Search the register:</p>}
      {(search ? searched.map((t) => ({ txn: t, m: scoreMatch(receipt, t) })) : cands).map(({ txn, m }) => (
        <div className="row" key={txn.id} onClick={() => onPick(txn)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onPick(txn); }}>
          <TxnSide t={txn} />
          <span className={'rc-conf ' + (m ? (m.score >= 85 ? 'high' : m.score >= 60 ? 'likely' : 'possible') : '')}>{m ? `${m.score}%` : 'manual'}</span>
        </div>
      ))}
      <input style={{ ...inputCss, marginTop: 6 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search payee, amount, check #, date" />
    </div>
  );
}

// ---- register lines with no receipt ---------------------------------------
function MissingTab({ store, missing, today }) {
  const { purchases, bankTxns, setTxnField, matchReceipt, addPurchase, properties = [], glAccounts = [], myName } = store;
  const [open, setOpen] = useState(null);       // txn id with the attach panel open
  const [showDone, setShowDone] = useState(false);
  const notNeeded = bankTxns.filter((t) => t.receiptStatus === 'not_needed');
  const openReceipts = purchases.filter((p) => !p.bankTxnId && p.status !== 'rejected');
  const total = missing.reduce((a, t) => a + (Number(t.amount) || 0), 0);

  return (
    <>
      <div className="card">
        <span className="field-label">Bank register lines with no receipt ({missing.length} · {fmtMoneyC(total)})</span>
        {missing.length === 0 && <p className="note">Every line that needs a receipt has one.</p>}
        {missing.map((t) => {
          const ranked = openReceipts.map((p) => ({ p, m: scoreMatch(p, t) })).filter((x) => x.m).sort((a, b) => b.m.score - a.m.score);
          return (
            <div className="pur-item" key={t.id}>
              <div className="row">
                <TxnSide t={t} />
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  {t.ageDays != null && <span className="chip sm" style={{ color: t.ageDays >= 7 ? 'var(--danger)' : t.ageDays >= 3 ? 'var(--warn)' : undefined }}>{t.ageDays}d</span>}
                  {t.receiptStatus === 'requested' && <span className="chip sm" style={{ color: 'var(--info)' }}>requested</span>}
                  {ranked.length > 0 && <span className="chip sm money">{ranked.length} possible</span>}
                  <button className="btn ghost sm" onClick={() => setOpen(open === t.id ? null : t.id)}>{open === t.id ? 'Close' : 'Resolve'}</button>
                </div>
              </div>
              {t.note && open !== t.id && <div className="note" style={{ margin: '-4px 0 8px' }}>{t.note}</div>}
              {open === t.id && (
                <ResolvePanel t={t} ranked={ranked} today={today} properties={properties} glAccounts={glAccounts}
                  setTxnField={setTxnField} matchReceipt={matchReceipt} addPurchase={addPurchase} myName={myName} onDone={() => setOpen(null)} />
              )}
            </div>
          );
        })}
      </div>
      <div className="card" style={{ marginTop: 'var(--gap)' }}>
        <button className="btn ghost sm" onClick={() => setShowDone((v) => !v)}>{showDone ? 'Hide' : 'Show'} lines marked “no receipt needed” ({notNeeded.length})</button>
        {showDone && notNeeded.map((t) => (
          <div className="row" key={t.id}>
            <TxnSide t={t} />
            <button className="btn ghost sm" onClick={() => setTxnField(t.id, { receiptStatus: 'needed' })}>Needs one</button>
          </div>
        ))}
      </div>
    </>
  );
}

function ResolvePanel({ t, ranked, properties, glAccounts, setTxnField, matchReceipt, addPurchase, myName, onDone }) {
  const [note, setNote] = useState(t.note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [form, setForm] = useState({
    vendor: (t.payee || '').replace(/^(pos debit|debit card purchase|checkcard|check card|ach (debit|withdrawal))\s+/i, '').replace(/\s+#?\d{3,}.*$/, '').slice(0, 60),
    propLabel: matchPropertyLabel(t.propLabel || '', properties) || '',
    glAccountId: t.glAccountId || '',
    paymentMethod: /check/i.test(t.txnType || '') || t.reference ? 'check' : /ach|transfer/i.test(`${t.txnType} ${t.payee}`) ? 'ach' : 'debit',
  });
  const fileRef = useRef(null);

  // upload the receipt here (office has the paper / email) — prefilled from the line, matched at once
  const upload = async (file) => {
    if (!file) return;
    setBusy(true); setErr(null);
    try {
      const saved = await addPurchase({
        vendor: form.vendor, amount: Number(t.amount), date: t.date, propLabel: form.propLabel || null,
        glAccountId: form.glAccountId || null, paymentMethod: form.paymentMethod || null, note: t.memo || '',
        submittedBy: myName || null,
      }, file);
      if (saved?.id) await matchReceipt(saved.id, t.id);
      onDone();
    } catch (e) { setErr(e.message || 'Could not save the receipt'); }
    finally { setBusy(false); }
  };

  return (
    <div className="rc-picker">
      {ranked.length > 0 && (
        <>
          <div className="field-label">Receipts already sent in that could be this</div>
          {ranked.slice(0, 5).map(({ p, m }) => (
            <div className="row" key={p.id} role="button" tabIndex={0} onClick={async () => { await matchReceipt(p.id, t.id); onDone(); }} onKeyDown={async (e) => { if (e.key === 'Enter') { await matchReceipt(p.id, t.id); onDone(); } }}>
              <div className="rc-side">
                <div className="t">{p.vendor || 'Receipt'} · <span className="mono money">{fmtMoneyC(Number(p.amount) || 0)}</span></div>
                <div className="s">{[fmtDate(p.date), p.propLabel, p.submittedBy && `by ${p.submittedBy}`].filter(Boolean).join(' · ')} — {m.reasons.join(', ')}</div>
              </div>
              <span className={'rc-conf ' + (m.score >= 85 ? 'high' : m.score >= 60 ? 'likely' : 'possible')}>{m.score}%</span>
            </div>
          ))}
        </>
      )}

      <div className="field-label" style={{ marginTop: ranked.length ? 10 : 0 }}>Have the receipt? Upload it here</div>
      <div className="grid g4" style={{ gap: 8 }}>
        <input style={inputCss} value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="Vendor" />
        <select style={inputCss} value={form.propLabel} onChange={(e) => setForm({ ...form, propLabel: e.target.value })}>
          <option value="">— property —</option>
          {properties.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
        </select>
        <select style={inputCss} value={form.glAccountId} onChange={(e) => setForm({ ...form, glAccountId: e.target.value })}>
          <option value="">— GL account —</option>
          {glAccounts.filter((g) => g.active !== false).map((g) => <option key={g.id} value={g.id}>{glText(g)}</option>)}
        </select>
        <select style={inputCss} value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}>
          {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <button className="btn ghost sm" onClick={() => fileRef.current?.click()} disabled={busy}><IcReceipt width={13} height={13} /> {busy ? 'Saving…' : 'Upload receipt & match'}</button>
        <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; upload(f); }} />
      </div>

      <div className="field-label" style={{ marginTop: 10 }}>Or</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input style={{ ...inputCss, flex: 1, minWidth: 180 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (who has it, what it was)" />
        <button className="btn ghost sm" onClick={async () => { await setTxnField(t.id, { receiptStatus: 'requested', note }); onDone(); }}>Mark requested</button>
        <button className="btn ghost sm" onClick={async () => { await setTxnField(t.id, { receiptStatus: 'not_needed', note }); onDone(); }}>No receipt needed</button>
      </div>
      {err && <p className="note" style={{ color: 'var(--danger)', margin: '6px 0 0' }}>{err}</p>}
    </div>
  );
}

// ---- search every receipt ---------------------------------------------------
const EMPTY_Q = { text: '', property: '', vendor: '', gl: '', method: '', from: '', to: '', min: '', max: '', status: '', match: '' };

function AllTab({ purchases, properties, glAccounts, glById, txnById, dupIds, updatePurchaseFields, matchReceipt, meta }) {
  const [q, setQ] = useState(EMPTY_Q);
  const [onlyDupes, setOnlyDupes] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setQ({ ...q, [k]: e.target.value });
  const rows = useMemo(() => {
    const r = filterReceipts(purchases, q, { glName: (id) => glText(glById.get(id)) });
    return (onlyDupes ? r.filter((p) => dupIds.has(p.id)) : r)
      .slice().sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || '')));
  }, [purchases, q, glById, onlyDupes, dupIds]);
  const total = rows.reduce((a, p) => a + (Number(p.amount) || 0), 0);
  const recode = async (id, patch) => { setErr(null); const r = await updatePurchaseFields(id, patch); if (r && r.ok === false) setErr(r.error || 'Could not save'); };
  const exportRows = () => exportReceiptsXlsx(rows.map((p) => ({
    date: p.date || '', vendor: p.vendor, property: p.propLabel, gl: glText(glById.get(p.glAccountId)), method: paymentLabel(p.paymentMethod),
    card: p.cardLast4, amount: p.amount, status: p.status, matched: !!p.bankTxnId, submittedBy: p.submittedBy, note: p.note,
  })), { brand: BRAND.company || BRAND.appName, orgName: meta?.org, label: describeQuery(q, glById) });
  const filtersOn = Object.values(q).some(Boolean) || onlyDupes;

  return (
    <div className="card">
      <div className="rc-filters">
        <input value={q.text} onChange={set('text')} placeholder="Search anything" aria-label="Search" />
        <input value={q.vendor} onChange={set('vendor')} placeholder="Vendor" aria-label="Vendor" />
        <select value={q.property} onChange={set('property')} aria-label="Property">
          <option value="">All properties</option>
          {properties.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
        </select>
        <select value={q.gl} onChange={set('gl')} aria-label="GL account">
          <option value="">All GL accounts</option>
          {glAccounts.map((g) => <option key={g.id} value={g.id}>{glText(g)}</option>)}
        </select>
        <input type="date" value={q.from} onChange={set('from')} aria-label="From date" />
        <input type="date" value={q.to} onChange={set('to')} aria-label="To date" />
        <input type="number" step="0.01" inputMode="decimal" value={q.min} onChange={set('min')} placeholder="Min $" aria-label="Minimum amount" />
        <input type="number" step="0.01" inputMode="decimal" value={q.max} onChange={set('max')} placeholder="Max $" aria-label="Maximum amount" />
        <select value={q.method} onChange={set('method')} aria-label="Payment method">
          <option value="">Any payment method</option>
          {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <select value={q.match} onChange={set('match')} aria-label="Matched">
          <option value="">Matched or not</option>
          <option value="matched">Matched to the register</option>
          <option value="unmatched">Not matched</option>
        </select>
        <select value={q.status} onChange={set('status')} aria-label="Status">
          <option value="">Any status</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
        <label className="note" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={onlyDupes} onChange={(e) => setOnlyDupes(e.target.checked)} style={{ width: 'auto' }} /> Possible duplicates
        </label>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <span className="field-label" style={{ margin: 0, flex: 1 }}>{rows.length} receipt{rows.length === 1 ? '' : 's'} · <span className="mono money">{fmtMoneyC(total)}</span></span>
        {filtersOn && <button className="btn ghost sm" onClick={() => { setQ(EMPTY_Q); setOnlyDupes(false); }}>Clear</button>}
        <button className="btn ghost sm" onClick={exportRows} disabled={!rows.length}><IcTable width={13} height={13} /> Excel</button>
      </div>
      {err && <p className="note" style={{ color: 'var(--danger)' }}>{err}</p>}
      <div className="rc-scroll">
        <table className="tbl">
          <thead><tr><th>Date</th><th>Vendor</th><th>Property</th><th>GL account</th><th>Paid by</th><th className="num">Amount</th><th>Register</th><th>Receipt</th></tr></thead>
          <tbody>
            {rows.slice(0, 300).map((p) => {
              const t = txnById.get(p.bankTxnId);
              return (
                <tr key={p.id} style={p.status === 'rejected' ? { opacity: 0.5 } : undefined}>
                  <td>{fmtDate(p.date || p.createdAt)}</td>
                  <td className="wrap">
                    {p.vendor || '—'}
                    {dupIds.has(p.id) && <span className="chip sm" style={{ marginLeft: 6, color: 'var(--warn)' }}>duplicate?</span>}
                    <div className="note" style={{ margin: 0 }}>{[p.submittedBy && `by ${p.submittedBy}`, p.note].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td>
                    <select value={p.propLabel || ''} onChange={(e) => recode(p.id, { propLabel: e.target.value || null })} aria-label="Property">
                      <option value="">—</option>
                      {properties.map((x) => <option key={x.id} value={x.name}>{x.name}</option>)}
                      {p.propLabel && !properties.some((x) => x.name === p.propLabel) && <option value={p.propLabel}>{p.propLabel}</option>}
                    </select>
                  </td>
                  <td>
                    <select value={p.glAccountId || ''} onChange={(e) => recode(p.id, { glAccountId: e.target.value || null })} aria-label="GL account">
                      <option value="">— uncoded —</option>
                      {glAccounts.filter((g) => g.active !== false || g.id === p.glAccountId).map((g) => <option key={g.id} value={g.id}>{glText(g)}</option>)}
                    </select>
                  </td>
                  <td>
                    <select value={p.paymentMethod || ''} onChange={(e) => recode(p.id, { paymentMethod: e.target.value || null })} aria-label="Payment method">
                      <option value="">—</option>
                      {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </td>
                  <td className="num">{fmtMoneyC(Number(p.amount) || 0)}</td>
                  <td>
                    {p.bankTxnId
                      ? <span title={t ? `${t.payee || ''} ${t.date}` : ''} style={{ color: 'var(--money)', display: 'inline-flex', gap: 4, alignItems: 'center' }}><IcCheck width={12} height={12} /> {t ? fmtDate(t.date) : 'matched'} <a style={{ color: 'var(--text-faint)', cursor: 'pointer' }} onClick={() => matchReceipt(p.id, null)} title="Unmatch" aria-label="Unmatch">×</a></span>
                      : p.paymentMethod === 'cash' ? <span className="note" style={{ margin: 0 }}>cash</span> : <span className="note" style={{ margin: 0 }}>—</span>}
                  </td>
                  <td>
                    {p.receiptPath
                      ? <span style={{ display: 'inline-flex', gap: 8 }}>
                          <a style={{ color: 'var(--info)', cursor: 'pointer' }} onClick={() => openReceipt(p).catch(() => setErr('Receipt unavailable'))}>View</a>
                          <a style={{ color: 'var(--info)', cursor: 'pointer' }} onClick={() => openReceipt(p, { download: true }).catch(() => setErr('Receipt unavailable'))} aria-label="Download"><IcImport width={13} height={13} /></a>
                        </span>
                      : <span className="note" style={{ margin: 0 }}>no image</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length > 300 && <p className="note">Showing the 300 most recent — narrow the search or export to Excel for all {rows.length}.</p>}
        {rows.length === 0 && <p className="note">No receipts match.</p>}
      </div>
    </div>
  );
}

function describeQuery(q, glById) {
  const parts = [];
  if (q.property) parts.push(q.property);
  if (q.gl) parts.push(glText(glById.get(q.gl)));
  if (q.vendor) parts.push(`vendor “${q.vendor}”`);
  if (q.from || q.to) parts.push(`${q.from || '…'} to ${q.to || '…'}`);
  if (q.method) parts.push(paymentLabel(q.method));
  if (q.text) parts.push(`“${q.text}”`);
  return parts.join(' · ') || 'all receipts';
}

// ---- the month, by property and GL account ---------------------------------
function ReportTab({ purchases, bankTxns, glAccounts, glById, today, meta }) {
  const months = useMemo(() => {
    const s = new Set([monthOf(today), ...purchases.map((p) => monthOf(p.date)).filter(Boolean), ...bankTxns.map((t) => monthOf(t.date)).filter(Boolean)]);
    return [...s].sort().reverse();
  }, [purchases, bankTxns, today]);
  const [month, setMonth] = useState(monthOf(today));
  const report = useMemo(() => monthlyReport(purchases, bankTxns, { month, glAccounts, today }), [purchases, bankTxns, month, glAccounts, today]);
  const rows = report.receipts.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).map((p) => ({
    date: p.date, vendor: p.vendor, property: p.propLabel || 'No property', gl: glText(glById.get(p.glAccountId)) || 'Uncoded',
    method: paymentLabel(p.paymentMethod), amount: Number(p.amount) || 0, matched: !!p.bankTxnId, submittedBy: p.submittedBy, note: p.note, card: p.cardLast4, status: p.status,
  }));
  const exportMeta = { brand: BRAND.company || BRAND.appName, orgName: meta?.org };
  const [popupBlocked, setPopupBlocked] = useState(false);
  const label = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); };

  return (
    <>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <select className="seg" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" style={{ padding: '7px 10px' }}>
            {months.map((m) => <option key={m} value={m}>{label(m)}</option>)}
          </select>
          <span style={{ flex: 1 }} />
          <button className="btn ghost sm" onClick={() => exportExpenseReportXlsx(report, rows, exportMeta)}><IcTable width={13} height={13} /> Excel</button>
          <button className="btn ghost sm" onClick={() => setPopupBlocked(!exportExpenseReportPdf(report, rows, exportMeta))}><IcDoc width={13} height={13} /> PDF</button>
        </div>
        {popupBlocked && <p className="note" style={{ color: 'var(--warn)' }}>The browser blocked the print window — allow pop-ups for this site and try again.</p>}
        <div className="rr-kpis" style={{ marginTop: 12, marginBottom: 0 }}>
          <div className="kpi-c"><span className="v mono money">{fmtMoneyC(report.total)}</span><span className="k">{report.count} receipt{report.count === 1 ? '' : 's'}</span></div>
          <div className="kpi-c"><span className="v mono">{report.matched}/{report.count}</span><span className="k">matched to register</span></div>
          <div className="kpi-c"><span className="v mono">{report.registerCount}</span><span className="k">register lines out</span></div>
          <div className="kpi-c"><span className="v mono" style={{ color: report.missing.length ? 'var(--warn)' : undefined }}>{report.missing.length}</span><span className="k">lines with no matched receipt</span></div>
          <div className="kpi-c"><span className="v mono">{fmtMoneyC(report.missingTotal)}</span><span className="k">unsupported</span></div>
          <div className="kpi-c"><span className="v mono">{report.receipts.filter((p) => !p.glAccountId).length}</span><span className="k">uncoded</span></div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 'var(--gap)' }}>
        <span className="field-label">By property and GL account</span>
        {report.grid.length === 0 ? <p className="note">No receipts dated in {label(month)}.</p> : (
          <div className="rc-scroll">
            <table className="tbl rc-grid">
              <thead><tr><th>Property</th>{report.accounts.map((a) => <th key={a.name} className="num">{a.name}</th>)}<th className="num">Total</th></tr></thead>
              <tbody>
                {report.grid.map((g) => (
                  <tr key={g.property}><td>{g.property}</td>{g.cells.map((c, i) => <td key={i} className="num">{c ? fmtMoneyC(c) : '–'}</td>)}<td className="num" style={{ fontWeight: 700 }}>{fmtMoneyC(g.total)}</td></tr>
                ))}
              </tbody>
              <tfoot><tr><td>Total</td>{report.accounts.map((a) => <td key={a.name} className="num">{fmtMoneyC(a.total)}</td>)}<td className="num">{fmtMoneyC(report.total)}</td></tr></tfoot>
            </table>
          </div>
        )}
        {report.methods.length > 0 && (
          <p className="note" style={{ marginTop: 10 }}>By payment method: {report.methods.map((m) => `${m.name} ${fmtMoneyC(m.total)}`).join(' · ')}</p>
        )}
      </div>

      {report.missing.length > 0 && (
        <div className="card" style={{ marginTop: 'var(--gap)' }}>
          <span className="field-label">Register lines in {label(month)} with no matched receipt</span>
          {report.missing.map((t) => (
            <div className="row" key={t.id}>
              <TxnSide t={t} />
              {t.receiptStatus === 'requested' && <span className="chip sm" style={{ color: 'var(--info)' }}>requested</span>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ---- bringing in the register and the chart of accounts -----------------------
function SetupTab({ store }) {
  const { bankTxns, glAccounts, properties = [], importRegister, addGlAccount, setGlActive, importGl, refreshGl, refreshRegister, removeTxn } = store;
  return (
    <>
      <RegisterImport bankTxns={bankTxns} properties={properties} importRegister={importRegister} />
      <RmPull refreshGl={refreshGl} refreshRegister={refreshRegister} />
      <GlManager glAccounts={glAccounts} addGlAccount={addGlAccount} setGlActive={setGlActive} importGl={importGl} />
      <RegisterList bankTxns={bankTxns} removeTxn={removeTxn} />
    </>
  );
}

function RegisterImport({ bankTxns, properties, importRegister }) {
  const [parsed, setParsed] = useState(null);     // parseBankRegister result + file name
  const [bankAccount, setBankAccount] = useState('');
  const [flip, setFlip] = useState(false);
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const fileRef = useRef(null);

  const reparse = (r, opts) => {
    const res = parseBankRegister(r, opts);
    // tie register property text to this workspace's buildings
    res.txns = res.txns.map((t) => ({ ...t, propLabel: t.propLabel ? (matchPropertyLabel(t.propLabel, properties) || t.propLabel) : null }));
    return res;
  };
  const onFile = async (f) => {
    if (!f) return;
    setMsg(null); setParsed(null);
    try {
      const r = await readSheetRows(f);
      setRows(r);
      setParsed({ ...reparse(r, { flip, bankAccount }), fileName: f.name });
    } catch (e) {
      setMsg({ kind: 'err', text: `Could not read that file (${e.message || 'unknown format'}). Use a .csv, .xlsx or .xls export.` });
    }
  };
  const redo = (opts) => { if (rows) setParsed((p) => ({ ...reparse(rows, opts), fileName: p?.fileName })); };
  const have = new Set(bankTxns.map((t) => t.externalId));
  const fresh = parsed?.txns?.filter((t) => !have.has(t.externalId)) || [];
  const doImport = async () => {
    setBusy(true); setMsg(null);
    try {
      const added = await importRegister(parsed.txns);
      setMsg({ kind: 'ok', text: `Added ${added} new line${added === 1 ? '' : 's'}${parsed.txns.length - added ? ` · ${parsed.txns.length - added} were already here` : ''}.` });
      setParsed(null); setRows(null);
    } catch (e) { setMsg({ kind: 'err', text: e.message || 'Import failed' }); }
    finally { setBusy(false); }
  };

  return (
    <div className="card">
      <span className="field-label">Import the bank register</span>
      <p className="note" style={{ marginTop: 0 }}>
        In Rent Manager, run the bank register report for the account (or download the account’s activity from the bank) and save it as CSV or Excel.
        Money going out is kept; deposits are skipped. Importing the same file twice adds nothing.
      </p>
      <div className="grid g2" style={{ gap: 8 }}>
        <input style={inputCss} value={bankAccount} onChange={(e) => { setBankAccount(e.target.value); redo({ flip, bankAccount: e.target.value }); }} placeholder="Bank account name (e.g. Operating ••2210)" />
        <label className="note" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={flip} onChange={(e) => { setFlip(e.target.checked); redo({ flip: e.target.checked, bankAccount }); }} style={{ width: 'auto' }} />
          Payments show as positive and deposits negative (flip)
        </label>
      </div>
      <div className="rc-drop" style={{ marginTop: 10 }} onClick={() => fileRef.current?.click()} role="button" tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter') fileRef.current?.click(); }}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files[0]); }}>
        <IcUpload width={16} height={16} style={{ verticalAlign: -3 }} /> Drop the register export here, or tap to choose (.csv, .xlsx, .xls)
      </div>
      <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,.txt,text/csv" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; onFile(f); }} />
      {msg && <p className="note" style={{ color: msg.kind === 'err' ? 'var(--danger)' : 'var(--money)' }}>{msg.text}</p>}

      {parsed && (
        <div style={{ marginTop: 10 }}>
          {parsed.error ? <p className="note" style={{ color: 'var(--danger)' }}>{parsed.error}</p> : (
            <>
              <p className="note">
                <b>{parsed.fileName}</b>: {parsed.txns.length} payment line{parsed.txns.length === 1 ? '' : 's'}
                {' '}({fresh.length} new) · skipped {parsed.skipped.deposits} deposit{parsed.skipped.deposits === 1 ? '' : 's'}
                {parsed.skipped.blank ? `, ${parsed.skipped.blank} blank/total` : ''}{parsed.skipped.unreadable ? `, ${parsed.skipped.unreadable} unreadable` : ''}
              </p>
              <div className="rc-scroll">
                <table className="tbl">
                  <thead><tr><th>Date</th><th>Payee</th><th>Memo</th><th>Ref</th><th>Property</th><th className="num">Amount</th></tr></thead>
                  <tbody>
                    {parsed.txns.slice(0, 8).map((t) => (
                      <tr key={t.externalId} style={have.has(t.externalId) ? { opacity: 0.5 } : undefined}>
                        <td>{t.date}</td><td className="wrap">{t.payee || '—'}</td><td className="wrap">{t.memo || ''}</td><td>{t.reference || ''}</td><td>{t.propLabel || ''}</td><td className="num">{fmtMoneyC(t.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {parsed.txns.length > 8 && <p className="note">…and {parsed.txns.length - 8} more.</p>}
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button className="btn ghost sm" onClick={() => { setParsed(null); setRows(null); }}>Cancel</button>
                <button className="btn grad sm" onClick={doImport} disabled={busy || !fresh.length}>{busy ? 'Importing…' : `Import ${fresh.length} line${fresh.length === 1 ? '' : 's'}`}</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// pull straight from Rent Manager (read-only), when the connection is set up in Integrations
function RmPull({ refreshGl, refreshRegister }) {
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [since, setSince] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 45); return localISO(d); });
  const run = async (what) => {
    setBusy(what); setMsg(null);
    try {
      const r = await triggerRmSync({ what, since: what === 'bank' ? since : null });
      if (what === 'gl') await refreshGl(); else await refreshRegister();
      const n = what === 'gl' ? r?.glAccounts ?? r?.count : r?.bankTxns ?? r?.count;
      setMsg({ kind: 'ok', text: r?.note || (n != null ? `Pulled ${n} ${what === 'gl' ? 'GL accounts' : 'register lines'} from Rent Manager.` : 'Done.') });
    } catch (e) { setMsg({ kind: 'err', text: e.message || 'Rent Manager pull failed' }); }
    finally { setBusy(null); }
  };
  return (
    <div className="card" style={{ marginTop: 'var(--gap)' }}>
      <span className="field-label">Pull from Rent Manager</span>
      {!isConfigured() ? (
        <p className="note">Once connected, the chart of accounts and the bank register (checks, card and ACH lines) come straight from Rent Manager — read-only; nothing is written back. Set up the connection in Integrations.</p>
      ) : (
        <>
          <p className="note" style={{ marginTop: 0 }}>Read-only. Uses the Rent Manager connection from Integrations; nothing is written back to Rent Manager.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn ghost sm" onClick={() => run('gl')} disabled={!!busy}><IcSync width={13} height={13} /> {busy === 'gl' ? 'Pulling…' : 'GL accounts'}</button>
            <span className="note" style={{ margin: 0 }}>Register since</span>
            <input type="date" value={since} onChange={(e) => setSince(e.target.value)} style={{ ...inputCss, width: 'auto' }} />
            <button className="btn ghost sm" onClick={() => run('bank')} disabled={!!busy}><IcCreditCard width={13} height={13} /> {busy === 'bank' ? 'Pulling…' : 'Bank register'}</button>
          </div>
        </>
      )}
      {msg && <p className="note" style={{ color: msg.kind === 'err' ? 'var(--danger)' : 'var(--money)' }}>{msg.text}</p>}
    </div>
  );
}

function GlManager({ glAccounts, addGlAccount, setGlActive, importGl }) {
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [msg, setMsg] = useState(null);
  const add = async () => {
    setMsg(null);
    try { await addGlAccount({ number, name }); setNumber(''); setName(''); }
    catch (e) { setMsg({ kind: 'err', text: e.message || 'Could not add' }); }
  };
  const doPaste = async () => {
    const rows = parseGlList(paste);
    if (!rows.length) return;
    try { await importGl(rows); setMsg({ kind: 'ok', text: `Imported ${rows.length} account${rows.length === 1 ? '' : 's'}.` }); setPaste(''); setShowPaste(false); }
    catch (e) { setMsg({ kind: 'err', text: e.message || 'Import failed' }); }
  };
  const list = showAll ? glAccounts : glAccounts.filter((g) => g.active !== false);
  return (
    <div className="card" style={{ marginTop: 'var(--gap)' }}>
      <span className="field-label">GL accounts — the expense categories crews pick from ({glAccounts.filter((g) => g.active !== false).length} active)</span>
      {glAccounts.length === 0 && <p className="note">None yet. Pull them from Rent Manager, paste them from its chart of accounts, or add the few your crews use.</p>}
      {list.map((g) => (
        <div className="row" key={g.id} style={g.active === false ? { opacity: 0.5 } : undefined}>
          <div className="lead"><div className="t"><span className="mono">{g.number}</span> {g.name}</div>{g.src === 'rm' && <div className="s">from Rent Manager</div>}</div>
          <button className="btn ghost sm" onClick={() => setGlActive(g.id, g.active === false)}>{g.active === false ? 'Show to crews' : 'Hide'}</button>
        </div>
      ))}
      {glAccounts.some((g) => g.active === false) && <button className="btn ghost sm" style={{ marginTop: 6 }} onClick={() => setShowAll((v) => !v)}>{showAll ? 'Hide hidden' : 'Show hidden'}</button>}
      <div className="grid g3" style={{ marginTop: 10, gap: 8 }}>
        <input style={inputCss} value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Number (6410)" />
        <input style={inputCss} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (Repairs - General)" />
        <button className="btn ghost sm" onClick={add} disabled={!name.trim()}>+ Add account</button>
      </div>
      <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setShowPaste((v) => !v)}>{showPaste ? 'Close' : 'Paste a list'}</button>
      {showPaste && (
        <div style={{ marginTop: 8 }}>
          <textarea style={{ ...inputCss, minHeight: 110, fontFamily: 'var(--mono)' }} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'6410\tRepairs - General\n6420\tRepairs - Plumbing\n6610, Vehicle - Fuel'} />
          <button className="btn grad sm" style={{ marginTop: 6 }} onClick={doPaste} disabled={!paste.trim()}>Import {parseGlList(paste).length || ''} accounts</button>
        </div>
      )}
      {msg && <p className="note" style={{ color: msg.kind === 'err' ? 'var(--danger)' : 'var(--money)' }}>{msg.text}</p>}
    </div>
  );
}

function RegisterList({ bankTxns, removeTxn }) {
  const [show, setShow] = useState(false);
  const byAcct = new Map();
  for (const t of bankTxns) byAcct.set(t.bankAccount || 'Unnamed account', (byAcct.get(t.bankAccount || 'Unnamed account') || 0) + 1);
  const dates = bankTxns.map((t) => t.date).filter(Boolean).sort();
  return (
    <div className="card" style={{ marginTop: 'var(--gap)' }}>
      <span className="field-label">Register on file ({bankTxns.length} lines{dates.length ? ` · ${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}` : ''})</span>
      {[...byAcct.entries()].map(([a, n]) => <div className="note" key={a} style={{ margin: '2px 0' }}>{a}: {n}</div>)}
      <button className="btn ghost sm" style={{ marginTop: 6 }} onClick={() => setShow((v) => !v)}>{show ? 'Hide lines' : 'Show lines'}</button>
      {show && bankTxns.slice(0, 200).map((t) => (
        <div className="row" key={t.id}>
          <TxnSide t={t} />
          {t.source !== 'rm' && <ConfirmButton label="Remove line?" onConfirm={() => removeTxn(t.id)} aria-label="Remove line"><IcX width={13} height={13} /></ConfirmButton>}
        </div>
      ))}
    </div>
  );
}
