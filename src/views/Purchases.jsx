import { useState, useMemo, useEffect } from 'react';
import { fmtMoneyC } from '../lib/rollups.js';
import { isConfigured, scanReceipt, checkStock, checkPurchaseDuplicates } from '../lib/backend/supabase.js';
import { openReceipt } from '../lib/receiptFile.js';
import { IcCheck, IcX, IcReceipt, IcSparkle, IcActivity, IcCreditCard, IcCamera, IcImport } from '../components/ui.jsx';
import { PAYMENT_METHODS, paymentLabel, duplicateKey, duplicateIdSet } from '../lib/expenses.js';
import { fileSha256 } from '../lib/fileHash.js';
import { localISO } from '../lib/dates.js';
import { BRAND } from '../brand/index.js';

// read a File into a base64 data: URL for the OCR call
function fileToDataUrl(f) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(f);
  });
}

// crew: submit material purchases with a receipt photo → office approves.
// materials land on the same job-cost spine as labor.
const STATUS_COLORS = { pending: 'var(--warn)', approved: 'var(--money)', rejected: 'var(--danger)' };

const inputStyle = {
  width: '100%', background: 'var(--surface-2)', border: '1px solid var(--line)',
  color: 'var(--text)', fontFamily: 'var(--font)', fontSize: 14, padding: 11, borderRadius: 3,
};

export default function Purchases({ store }) {
  const { purchases, addPurchase, setPurchaseStatus, properties, workOrders, role, purBackend,
    cards, addCard, removeCard, matchCard, vendors = [], vendorProducts = [], glAccounts = [], orgId, myName } = store;
  const vName = (id) => vendors.find((v) => v.id === id)?.name || '';
  const isStaff = role === 'admin' || role === 'manager';
  const [showCards, setShowCards] = useState(false);
  const [matched, setMatched] = useState(null);       // auto-filed via a known card
  const [scannedCard, setScannedCard] = useState(null); // {last4, brand} unregistered
  const [draft, setDraft] = useState(null);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState(null);   // { kind:'err'|'ok', text }
  const [flags, setFlags] = useState([]);          // AI price-match flags
  const [items, setItems] = useState([]);          // itemized line items from scan
  const [stock, setStock] = useState(null);        // [{name, availability, source, eta, note}]
  const [stockBusy, setStockBusy] = useState(false);
  const [stockErr, setStockErr] = useState(null);
  const [dupes, setDupes] = useState([]);          // receipts this one looks like
  const [hashing, setHashing] = useState(false);

  const activeGl = useMemo(() => glAccounts.filter((g) => g.active !== false), [glAccounts]);
  const glById = useMemo(() => new Map(glAccounts.map((g) => [g.id, g])), [glAccounts]);
  const dupIds = useMemo(() => (isStaff ? duplicateIdSet(purchases) : new Set()), [purchases, isStaff]);

  // duplicate check as the form fills: the same file is certain, the same
  // vendor + amount + date is likely. Connected, the database answers (so a
  // tech is warned about a receipt someone else already sent, without seeing
  // other people's receipts); in demo mode the list on this device does.
  const dKey = draft ? `${draft.fileHash || ''}|${duplicateKey({ vendor: draft.vendor, amount: draft.amount, date: draft.date }) || ''}` : '';
  useEffect(() => {
    const empty = !draft || dKey === '|';
    let alive = true;
    const t = setTimeout(async () => {
      let found;
      if (empty) found = [];
      else if (isConfigured() && orgId && purBackend === 'db') {
        found = await checkPurchaseDuplicates(orgId, { hash: draft.fileHash, vendor: draft.vendor, amount: draft.amount, date: draft.date }).catch(() => []);
      } else {
        const k = duplicateKey({ vendor: draft.vendor, amount: draft.amount, date: draft.date });
        found = purchases.filter((p) => p.status !== 'rejected' && ((draft.fileHash && p.fileHash === draft.fileHash) || (k && duplicateKey(p) === k)))
          .map((p) => ({ id: p.id, reason: draft.fileHash && p.fileHash === draft.fileHash ? 'same_file' : 'same_details', vendor: p.vendor, amount: p.amount, date: p.date, submittedBy: p.submittedBy }));
      }
      if (alive) setDupes(found);
    }, empty ? 0 : 350);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dKey, orgId, purBackend]);

  const openWos = useMemo(() => workOrders.filter((w) => w.status === 'open' || w.status === 'in_progress'), [workOrders]);
  const pending = purchases.filter((p) => p.status === 'pending');
  const decided = purchases.filter((p) => p.status !== 'pending');
  const approvedTotal = purchases.filter((p) => p.status === 'approved').reduce((a, p) => a + (p.amount || 0), 0);

  const save = async () => {
    setBusy(true);
    try {
      await addPurchase({
        ...draft, amount: parseFloat(draft.amount), lineItems: items.length ? items : undefined,
        glAccountId: draft.glAccountId || null, paymentMethod: draft.paymentMethod || null,
        cardLast4: draft.cardLast4 || null, submittedBy: draft.submittedBy || myName || null,
      }, file);
      reset();
    }
    finally { setBusy(false); }
  };

  const reset = () => { setDraft(null); setFile(null); setScanMsg(null); setFlags([]); setItems([]); setStock(null); setStockErr(null); setMatched(null); setScannedCard(null); setDupes([]); };

  // one-tap: remember this new card for the chosen building so it auto-files next time
  const saveScannedCard = async () => {
    if (!scannedCard || !draft?.propLabel) return;
    await addCard({ last4: scannedCard.last4, brand: scannedCard.brand, propLabel: draft.propLabel, kind: draft.paymentMethod === 'credit' ? 'credit' : 'debit' });
    setMatched({ propLabel: draft.propLabel, last4: scannedCard.last4 });
    setScannedCard(null);
  };

  const runStock = async () => {
    setStockErr(null); setStockBusy(true);
    try { setStock(await checkStock(items.map((li) => ({ description: li.description, qty: li.qty })), draft?.propLabel || null)); }
    catch (e) { setStockErr(e.message || 'Could not check stock'); }
    finally { setStockBusy(false); }
  };

  // pick a receipt photo, read it with Claude, prefill the form
  const onPickReceipt = async (f) => {
    setFile(f || null);
    setScanMsg(null); setFlags([]); setMatched(null); setScannedCard(null);
    if (f) {
      setHashing(true);
      fileSha256(f).then((h) => setDraft((d) => (d ? { ...d, fileHash: h } : d))).finally(() => setHashing(false));
    } else setDraft((d) => (d ? { ...d, fileHash: null } : d));
    if (!f || !isConfigured()) return;
    setScanning(true);
    try {
      const dataUrl = await fileToDataUrl(f);
      const r = await scanReceipt(dataUrl, f.type || 'image/jpeg');
      // auto-file to a property by the card used, if we know that card
      const card = r.cardLast4 ? matchCard(r.cardLast4) : null;
      if (card) setMatched({ propLabel: card.propLabel, last4: r.cardLast4 });
      else if (r.cardLast4) setScannedCard({ last4: r.cardLast4, brand: r.cardBrand || '' });
      // how it was paid: a registered card knows its kind; else what the receipt says
      const method = card?.kind || (r.paymentMethod && PAYMENT_METHODS.some((m) => m.id === r.paymentMethod) ? r.paymentMethod : null);
      setDraft((d) => ({
        ...d,
        vendor: r.vendor || d.vendor,
        amount: r.total ? String(r.total) : d.amount,
        note: d.note || (r.lineItems?.length ? r.lineItems.map((li) => li.description).slice(0, 3).join(', ') : ''),
        category: r.category || d.category,
        date: r.date || d.date,
        propLabel: card ? card.propLabel : (d.propLabel || null),
        paymentMethod: d.paymentMethod || method || '',
        cardLast4: r.cardLast4 || d.cardLast4 || '',
        glAccountId: d.glAccountId || '',
      }));
      setFlags(r.priceFlags || []);
      setItems(r.lineItems || []);
      setStock(null); setStockErr(null);
      const parts = [`Read ${r.lineItems?.length || 0} line items`];
      if (r.priceFlags?.length) parts.push(`${r.priceFlags.length} price flag${r.priceFlags.length > 1 ? 's' : ''}`);
      if (card) parts.push(`auto-filed to ${card.propLabel} via card ••${r.cardLast4}`);
      else if (r.cardLast4) parts.push(`card ••${r.cardLast4} (unregistered)`);
      setScanMsg({ kind: 'ok', text: parts.join(' · ') });
    } catch (e) {
      setScanMsg({ kind: 'err', text: e.message || 'Could not read receipt' });
    } finally {
      setScanning(false);
    }
  };

  return (
    <div>
      <div className="view-head">
        <h1>{BRAND.whiteLabel ? 'Receipts' : 'Purchases'}</h1>
        <p>{isStaff ? 'Material spend, receipt-backed — approve to add it to job cost' : 'Bought materials? Snap the receipt, get reimbursed'}</p>
      </div>

      {purBackend === 'local' && isConfigured() && (
        <div className="offline">◐ Stored on this device — syncs to the cloud once the purchases migration is applied.</div>
      )}

      {isStaff && (
        <div style={{ marginBottom: 'var(--gap)' }}>
          <button className="btn ghost sm" onClick={() => setShowCards((v) => !v)}>
            <IcCreditCard width={14} height={14} /> Property cards {cards.length > 0 ? `(${cards.length})` : ''}
          </button>
          {showCards && <CardManager cards={cards} properties={properties} addCard={addCard} removeCard={removeCard} />}
        </div>
      )}

      {isStaff && (
        <div className="rr-kpis n3">
          <div className="kpi-c"><span className="v mono money">{fmtMoneyC(approvedTotal)}</span><span className="k">approved spend</span></div>
          <div className="kpi-c"><span className="v mono">{pending.length}</span><span className="k">awaiting review</span></div>
          <div className="kpi-c"><span className="v mono">{purchases.length}</span><span className="k">receipts</span></div>
        </div>
      )}

      {!draft && (
        <button className="btn grad" style={{ marginBottom: 'var(--gap)' }} onClick={() => setDraft({ vendor: '', amount: '', note: '', category: '', date: localISO(new Date()), paymentMethod: '', glAccountId: '', cardLast4: '', fileHash: null })}>
          + New receipt
        </button>
      )}

      {draft && (
        <div className="card" style={{ marginBottom: 'var(--gap)' }}>
          <span className="field-label">New purchase</span>

          {/* quick-pick from favorite products — fills vendor, amount, note, category */}
          {vendorProducts.filter((p) => p.favorite).length > 0 && (
            <div style={{ marginTop: 8, marginBottom: 4 }}>
              <div className="field-label" style={{ marginBottom: 4 }}>Reorder a favorite</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {vendorProducts.filter((p) => p.favorite).slice(0, 12).map((p) => (
                  <button key={p.id} className="chip" style={{ cursor: 'pointer', border: '1px solid var(--line)' }}
                    onClick={() => setDraft({ ...draft, vendor: vName(p.vendorId) || draft.vendor, amount: p.price != null ? String(p.price) : draft.amount, note: p.name, category: p.category || draft.category })}>
                    ★ {p.name}{p.price != null ? ` · $${Number(p.price).toFixed(2)}` : ''}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid g2" style={{ marginTop: 8 }}>
            <div>
              <div className="field-label">Vendor</div>
              <input style={inputStyle} list="fav-vendors" value={draft.vendor} onChange={(e) => setDraft({ ...draft, vendor: e.target.value })} placeholder="Home Depot" />
              <datalist id="fav-vendors">
                {vendors.slice().sort((a, b) => (Number(b.favorite) - Number(a.favorite)) || a.name.localeCompare(b.name)).map((v) => <option key={v.id} value={v.name} />)}
              </datalist>
            </div>
            <div>
              <div className="field-label">Amount</div>
              <input style={inputStyle} type="number" step="0.01" inputMode="decimal" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} placeholder="0.00" />
            </div>
            <div>
              <div className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>Property {matched && <span className="chip" style={{ color: 'var(--money)' }}><IcCreditCard width={11} height={11} /> card ••{matched.last4}</span>}</div>
              <select style={{ ...inputStyle, ...(matched ? { borderColor: 'var(--money)' } : null) }} value={draft.propLabel || ''} onChange={(e) => { setDraft({ ...draft, propLabel: e.target.value || null }); setMatched(null); }}>
                <option value="">— pick property —</option>
                {properties.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <div className="field-label">Work order (optional)</div>
              <select style={inputStyle} value={draft.workOrderId || ''} onChange={(e) => setDraft({ ...draft, workOrderId: e.target.value || null })}>
                <option value="">— none —</option>
                {openWos.map((w) => <option key={w.id} value={w.id}>{w.task}</option>)}
              </select>
            </div>
            <div>
              <div className="field-label">Date on the receipt</div>
              <input style={inputStyle} type="date" value={draft.date || ''} max={localISO(new Date())} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
            </div>
            <div>
              <div className="field-label">Expense category (GL account)</div>
              <select style={inputStyle} value={draft.glAccountId || ''} onChange={(e) => setDraft({ ...draft, glAccountId: e.target.value })}>
                <option value="">{activeGl.length ? '— pick a category —' : '— office sets this —'}</option>
                {activeGl.map((g) => <option key={g.id} value={g.id}>{[g.number, g.name].filter(Boolean).join(' · ')}</option>)}
              </select>
            </div>
          </div>
          <div style={{ height: 12 }} />
          <div className="field-label">Paid with</div>
          <div className="pick" role="radiogroup" aria-label="Payment method">
            {PAYMENT_METHODS.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={draft.paymentMethod === m.id}
                className={draft.paymentMethod === m.id ? 'on' : ''}
                onClick={() => setDraft({ ...draft, paymentMethod: draft.paymentMethod === m.id ? '' : m.id })}>
                {m.label}
              </button>
            ))}
          </div>
          {(draft.paymentMethod === 'debit' || draft.paymentMethod === 'credit') && (
            <div style={{ marginTop: 8, maxWidth: 200 }}>
              <div className="field-label">Card last 4 {matched && <span style={{ color: 'var(--money)', fontWeight: 400 }}>· from the receipt</span>}</div>
              <input style={inputStyle} inputMode="numeric" value={draft.cardLast4 || ''} placeholder="1234"
                onChange={(e) => setDraft({ ...draft, cardLast4: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
            </div>
          )}
          <div style={{ height: 12 }} />
          <div className="field-label">Note</div>
          <input style={inputStyle} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="what it was for" />
          <div style={{ height: 12 }} />
          <div className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <IcReceipt width={12} height={12} /> Receipt photo {isConfigured() && <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>— we read it for you</span>}
          </div>
          <label className={'upload-tile' + (scanning ? ' busy' : '')}>
            <span className="ut-ic">{file ? <IcCheck width={18} height={18} /> : <IcCamera width={18} height={18} />}</span>
            <span className="ut-main">
              <span className="ut-title">{file ? file.name : scanning ? 'Reading…' : 'Snap or upload a receipt'}</span>
              <span className="ut-sub">{isConfigured() ? 'Photo or PDF — we’ll read it for you' : 'Camera & AI reading activate once connected'}</span>
            </span>
            <input type="file" accept="image/*,application/pdf" onChange={(e) => { const f = e.target.files[0] || null; e.target.value = ''; onPickReceipt(f); }} />
          </label>
          {scanning && <p className="note" style={{ marginTop: 6 }}>◐ Reading receipt with AI…</p>}
          {scanMsg && <p className="note" style={{ marginTop: 6, color: scanMsg.kind === 'err' ? 'var(--danger)' : 'var(--money)' }}>{scanMsg.text}</p>}
          {!isConfigured() && <p className="note" style={{ marginTop: 6 }}>Photo uploads and AI receipt reading activate once connected to the cloud.</p>}
          {hashing && <p className="note" style={{ marginTop: 6 }}>◐ Checking for duplicates…</p>}

          {dupes.length > 0 && (
            <div className="card dup-warn" role="alert">
              <div style={{ fontWeight: 700, fontSize: 13 }}>
                {dupes.some((d) => d.reason === 'same_file') ? 'This receipt was already sent in' : 'This looks like a receipt already sent in'}
              </div>
              {dupes.slice(0, 3).map((d) => (
                <div className="note" key={d.id} style={{ margin: '4px 0 0' }}>
                  {d.vendor || 'Purchase'} · <span className="mono">{fmtMoneyC(Number(d.amount) || 0)}</span>
                  {d.date ? ` · ${new Date(`${d.date}T00:00:00`).toLocaleDateString()}` : ''}
                  {d.submittedBy ? ` · by ${d.submittedBy}` : ''}
                  {' · '}{d.reason === 'same_file' ? 'same photo or file' : 'same vendor, amount and date'}
                </div>
              ))}
              <div className="note" style={{ margin: '6px 0 0' }}>Send it again only if it is a second, separate purchase.</div>
            </div>
          )}

          {scannedCard && isStaff && (
            <div className="card" style={{ marginTop: 10, borderColor: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 160 }}>
                <div style={{ fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', gap: 5 }}><IcCreditCard width={13} height={13} /> New card {scannedCard.brand} ••{scannedCard.last4}</div>
                <div className="note" style={{ margin: 0 }}>Save it to {draft.propLabel ? <b>{draft.propLabel}</b> : 'a building'} so future receipts auto-file.</div>
              </div>
              <button className="btn ghost sm" onClick={saveScannedCard} disabled={!draft.propLabel}>Save card</button>
            </div>
          )}

          {items.length > 0 && (
            <div className="itemize">
              <div className="itemize-head">
                <span className="field-label" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 5 }}><IcSparkle width={13} height={13} /> Itemized · {items.length} {items.length === 1 ? 'item' : 'items'}</span>
                <span className="mono money" style={{ fontWeight: 700 }}>{fmtMoneyC(items.reduce((a, li) => a + (li.amount || 0), 0))}</span>
              </div>
              {items.map((li, i) => {
                const flagged = flags.find((f) => f.item && li.description && f.item.toLowerCase().includes(li.description.toLowerCase().slice(0, 8)));
                const s = stock?.[i];
                return (
                  <div className="item-row" key={i}>
                    <div className="ir-main">
                      <div className="ir-desc">{li.description}{flagged && <span className="chip warn sm" style={{ marginLeft: 6 }}>over</span>}</div>
                      <div className="ir-sub">{li.qty || 1} × {fmtMoneyC(li.unitPrice || 0)}{s && <> · <span className={'avail ' + s.availability}>{s.availability === 'pickup' ? 'Pickup' : 'Order'} · {s.source}{s.eta ? ` · ${s.eta}` : ''}</span></>}</div>
                    </div>
                    <div className="ir-amt mono money">{fmtMoneyC(li.amount || 0)}</div>
                  </div>
                );
              })}
              <div className="itemize-foot">
                {stock ? (
                  <span className="note" style={{ margin: 0 }}>
                    <b style={{ color: 'var(--money)' }}>{stock.filter((s) => s.availability === 'pickup').length} pickup</b> · <b style={{ color: 'var(--warn)' }}>{stock.filter((s) => s.availability === 'order').length} to order</b>
                  </span>
                ) : <span className="note" style={{ margin: 0 }}>Check what's in stock locally vs needs ordering</span>}
                <button className="btn ghost sm" onClick={runStock} disabled={stockBusy || !isConfigured()}>
                  <IcActivity width={13} height={13} /> {stockBusy ? 'Checking…' : stock ? 'Re-check stock' : 'Check local stock'}
                </button>
              </div>
              {stockErr && <p className="note" style={{ color: 'var(--danger)', margin: '6px 0 0' }}>{stockErr}</p>}
            </div>
          )}

          {flags.length > 0 && (
            <div className="card" style={{ marginTop: 12, borderColor: 'color-mix(in srgb, var(--warn) 20%, transparent)', background: 'var(--surface-2)' }}>
              <span className="field-label" style={{ color: 'var(--warn)' }}>Price check — review before approving</span>
              {flags.map((f, i) => (
                <div className="note" key={i} style={{ margin: '4px 0 0' }}>
                  <b>{f.item}</b> — paid <span className="mono money">{fmtMoneyC(f.paid || 0)}</span>
                  {f.typical ? <> · typical ~<span className="mono">{fmtMoneyC(f.typical)}</span></> : null}
                  {f.note ? ` · ${f.note}` : ''}
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
            <button className="btn ghost" style={{ flex: 1 }} onClick={reset}>Cancel</button>
            <button className="btn grad" style={{ flex: 2 }} onClick={save} disabled={busy || hashing || !(parseFloat(draft.amount) > 0)}>
              {busy ? 'Saving…' : dupes.length ? 'Submit anyway' : 'Submit receipt'}
            </button>
          </div>
        </div>
      )}

      <div className="card">
        <span className="field-label">{isStaff ? `Awaiting review (${pending.length})` : `Submitted (${pending.length})`}</span>
        {pending.length === 0 && <p className="note">Nothing pending.</p>}
        {pending.map((p) => <PurRow key={p.id} p={p} isStaff={isStaff} setPurchaseStatus={setPurchaseStatus} gl={glById.get(p.glAccountId)} dup={dupIds.has(p.id)} />)}
      </div>

      {decided.length > 0 && (
        <div className="card" style={{ marginTop: 'var(--gap)' }}>
          <span className="field-label">History ({decided.length})</span>
          {decided.map((p) => <PurRow key={p.id} p={p} isStaff={isStaff} setPurchaseStatus={setPurchaseStatus} gl={glById.get(p.glAccountId)} dup={dupIds.has(p.id)} decided />)}
        </div>
      )}
    </div>
  );
}

// register each property's card so receipts auto-file by the card's last 4
function CardManager({ cards, properties, addCard, removeCard }) {
  const [last4, setLast4] = useState('');
  const [brand, setBrand] = useState('');
  const [propLabel, setPropLabel] = useState('');
  const [kind, setKind] = useState('debit');
  const [busy, setBusy] = useState(false);
  const add = async () => { setBusy(true); try { await addCard({ last4, brand, propLabel, kind }); setLast4(''); setBrand(''); setPropLabel(''); } finally { setBusy(false); } };
  const ok = last4.replace(/\D/g, '').length === 4 && propLabel;
  return (
    <div className="card" style={{ marginTop: 8 }}>
      <span className="field-label">Cards on file — receipts auto-file to the matching building</span>
      {cards.length === 0 && <p className="note">No cards yet. Add each building's card so a scanned receipt files itself.</p>}
      {cards.map((c) => (
        <div className="row" key={c.id}>
          <div className="lead">
            <div className="t"><IcCreditCard width={13} height={13} style={{ verticalAlign: -2 }} /> {c.brand || 'Card'} ••{c.last4}{c.kind ? <span className="chip sm" style={{ marginLeft: 6 }}>{c.kind}</span> : null}</div>
            <div className="s">{c.propLabel}</div>
          </div>
          <button className="btn ghost sm icon-btn" style={{ color: 'var(--text-faint)' }} onClick={() => removeCard(c.id)} aria-label="Remove"><IcX width={14} height={14} /></button>
        </div>
      ))}
      <div className="grid g4" style={{ marginTop: 10, gap: 8 }}>
        <input style={{ ...inputStyle, padding: 9 }} value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="Last 4" inputMode="numeric" />
        <input style={{ ...inputStyle, padding: 9 }} value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Visa (optional)" />
        <select style={{ ...inputStyle, padding: 9 }} value={propLabel} onChange={(e) => setPropLabel(e.target.value)}>
          <option value="">— building —</option>
          {properties.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
        </select>
        <select style={{ ...inputStyle, padding: 9 }} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Card type">
          <option value="debit">Debit card</option>
          <option value="credit">Credit card</option>
        </select>
      </div>
      <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={add} disabled={busy || !ok}>+ Add card</button>
    </div>
  );
}

function PurRow({ p, isStaff, setPurchaseStatus, decided, gl, dup }) {
  const [receiptUrl, setReceiptUrl] = useState(null);
  const [open, setOpen] = useState(false);
  const items = p.lineItems || [];
  const viewReceipt = (download) => openReceipt(p, { download }).catch(() => setReceiptUrl('err'));
  return (
    <div className="pur-item">
      <div className="row">
        <div className="lead">
          <div className="t">{p.vendor || 'Purchase'} — <span className="mono money">{fmtMoneyC(p.amount || 0)}</span></div>
          <div className="s">
            {[p.propLabel, p.note, p.submittedBy && `by ${p.submittedBy}`, new Date(p.date ? `${p.date}T00:00:00` : p.createdAt).toLocaleDateString()].filter(Boolean).join(' · ')}
            {p.receiptPath && <> · <a onClick={() => viewReceipt(false)} style={{ color: 'var(--info)', cursor: 'pointer' }}>receipt</a>
              {' '}<a onClick={() => viewReceipt(true)} style={{ color: 'var(--info)', cursor: 'pointer' }} aria-label="Download receipt" title="Download"><IcImport width={12} height={12} style={{ verticalAlign: -2 }} /></a></>}
            {items.length > 0 && <> · <a onClick={() => setOpen((o) => !o)} style={{ color: 'var(--accent)', cursor: 'pointer' }}>{open ? 'hide items' : `${items.length} items`}</a></>}
            {receiptUrl === 'err' && ' (unavailable)'}
          </div>
          {(gl || p.paymentMethod || p.bankTxnId || dup || (!p.receiptPath && isStaff)) && (
            <div className="pur-tags">
              {gl && <span className="chip sm">{gl.number || gl.name}</span>}
              {p.paymentMethod && <span className="chip sm">{paymentLabel(p.paymentMethod)}{p.cardLast4 ? ` ••${p.cardLast4}` : ''}</span>}
              {p.bankTxnId && <span className="chip sm" style={{ color: 'var(--money)' }}><IcCheck width={10} height={10} /> in register</span>}
              {dup && <span className="chip sm" style={{ color: 'var(--warn)' }}>possible duplicate</span>}
              {!p.receiptPath && isStaff && <span className="chip sm" style={{ color: 'var(--text-faint)' }}>no image</span>}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span className="chip" style={{ color: STATUS_COLORS[p.status] }}>{p.status}</span>
          {isStaff && !decided && (
            <>
              <button className="btn ghost sm icon-btn" style={{ color: 'var(--money)' }} onClick={() => setPurchaseStatus(p.id, 'approved')} aria-label="Approve"><IcCheck width={15} height={15} /></button>
              <button className="btn ghost sm icon-btn" style={{ color: 'var(--danger)' }} onClick={() => setPurchaseStatus(p.id, 'rejected')} aria-label="Reject"><IcX width={15} height={15} /></button>
            </>
          )}
        </div>
      </div>
      {open && items.length > 0 && (
        <div className="pur-items">
          {items.map((li, i) => (
            <div className="pur-item-row" key={i}>
              <span className="pi-desc">{li.description}</span>
              <span className="pi-qty mono">{li.qty || 1} × {fmtMoneyC(li.unitPrice || 0)}</span>
              <span className="pi-amt mono money">{fmtMoneyC(li.amount || 0)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
