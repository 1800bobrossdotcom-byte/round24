// ============================================================
// Receipts ↔ bank register: the reconciliation engine. Pure functions, no
// DOM, no backend — so every rule here is unit-tested (see
// __tests__/expenses.test.js) and the views only render what this decides.
//
// The accounting system (Rent Manager) stays the books. Its bank register
// already holds every debit-card, check and ACH line, imported by Bank Sync;
// what it lacks is the receipt. Round24 collects the receipt from the person
// who made the purchase, codes it (property, GL account, payment method) and
// pins it to the register line it belongs to — never creating a second
// expense for the same money.
//
// Shapes (as the store hands them over):
//   receipt  { id, vendor, amount, date 'YYYY-MM-DD', propLabel, glAccountId,
//              paymentMethod, cardLast4, fileHash, bankTxnId, status, … }
//   txn      { id, date 'YYYY-MM-DD', amount (>0 = money out), payee, memo,
//              reference, bankAccount, txnType, propLabel, glAccountId,
//              receiptStatus 'needed'|'not_needed'|'requested' }
// ============================================================

export const PAYMENT_METHODS = [
  { id: 'debit', label: 'Debit card' },
  { id: 'credit', label: 'Credit card' },
  { id: 'check', label: 'Check' },
  { id: 'ach', label: 'ACH / transfer' },
  { id: 'cash', label: 'Cash' },
];
export const paymentLabel = (id) => PAYMENT_METHODS.find((m) => m.id === id)?.label || '';

const DAY = 86400000;
const cents = (n) => Math.round((Number(n) || 0) * 100);
const toDay = (iso) => (iso ? Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) : NaN);
export const daysBetween = (a, b) => Math.round((toDay(b) - toDay(a)) / DAY);

// ---- vendor names -----------------------------------------------------------
// Bank lines read "POS DEBIT THE HOME DEPOT #1234 ROCHESTER NY"; receipts read
// "The Home Depot". Strip the card-network noise, store numbers and the
// punctuation, then compare what is left.
const NOISE = new Set([
  'pos', 'debit', 'dbt', 'purchase', 'purch', 'card', 'checkcard', 'chkcard', 'visa', 'mc', 'mastercard',
  'ach', 'withdrawal', 'payment', 'pmt', 'recurring', 'online', 'web', 'the', 'inc', 'llc', 'co', 'corp',
  'company', 'store', 'stores', 'sq', 'tst', 'pp', 'paypal', 'www', 'com', 'and',
]);
export function vendorTokens(s) {
  return String(s || '').toLowerCase()
    .replace(/['’`]/g, '')              // lowe's → lowes
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((t) => t && !NOISE.has(t) && !/^\d+$/.test(t) && t.length > 1);
}
export const normVendor = (s) => vendorTokens(s).join('');

// 0..1: how well a receipt's vendor is named by a bank line's text
export function vendorSimilarity(receiptVendor, bankText) {
  const r = vendorTokens(receiptVendor);
  if (!r.length) return 0;
  const bTokens = vendorTokens(bankText);
  const bCompact = bTokens.join('');
  const rCompact = r.join('');
  if (rCompact.length >= 4 && bCompact.includes(rCompact)) return 1;
  if (bCompact.length >= 4 && rCompact.includes(bCompact)) return 0.9;
  // token overlap, allowing a 4-letter prefix match ("depot" ~ "depo", "ferguson" ~ "ferg")
  const hit = (t) => bTokens.some((b) => b === t || (t.length >= 4 && b.length >= 4 && (b.startsWith(t.slice(0, 4)) || t.startsWith(b.slice(0, 4)))));
  const found = r.filter(hit).length;
  return found / r.length;
}

// ---- one receipt against one register line ----------------------------------
// Returns null when the pair cannot be the same money; otherwise a score
// (0–100) and the reasons, worded for the person confirming it.
export function scoreMatch(receipt, txn) {
  if (!receipt || !txn) return null;
  if (receipt.paymentMethod === 'cash') return null;          // cash never reaches the register
  const rc = cents(receipt.amount), tc = cents(txn.amount);
  if (rc <= 0 || tc <= 0) return null;
  const diff = Math.abs(rc - tc);
  // exact to the cent, or within 1% / $1 (fuel pre-auths, a tip added later)
  const amountClose = diff <= Math.max(100, Math.round(rc * 0.01));
  if (diff !== 0 && !amountClose) return null;
  const rDate = receipt.date, tDate = txn.date;
  const lag = rDate && tDate ? daysBetween(rDate, tDate) : null;  // bank posts after the purchase
  if (lag !== null && (lag < -3 || lag > 10)) return null;

  const reasons = [];
  let score = 0;
  if (diff === 0) { score += 50; reasons.push('same amount'); }
  else { score += 25; reasons.push(`amount differs by $${(diff / 100).toFixed(2)}`); }

  if (lag === null) reasons.push('no date to compare');
  else if (lag >= 0 && lag <= 1) { score += 30; reasons.push(lag === 0 ? 'same day' : 'posted next day'); }
  else if (lag >= 2 && lag <= 3) { score += 22; reasons.push(`posted ${lag} days later`); }
  else if (lag >= 4 && lag <= 6) { score += 12; reasons.push(`posted ${lag} days later`); }
  else if (lag > 6) { score += 4; reasons.push(`posted ${lag} days later`); }
  else { score += 8; reasons.push(`register date ${-lag} day${lag === -1 ? '' : 's'} before the receipt`); }

  const sim = vendorSimilarity(receipt.vendor, [txn.payee, txn.memo].filter(Boolean).join(' '));
  if (sim >= 0.99) { score += 20; reasons.push('vendor named on the bank line'); }
  else if (sim >= 0.5) { score += Math.round(20 * sim); reasons.push('vendor partly matches'); }

  const memo = `${txn.memo || ''} ${txn.payee || ''}`;
  // masked card numbers: "XXXX4471", "************4471", "CARD 4471" — but not inside a longer number
  if (/^\d{4}$/.test(receipt.cardLast4 || '') && new RegExp(`(?:^|\\D)${receipt.cardLast4}(?!\\d)`).test(memo)) { score += 8; reasons.push(`card ••${receipt.cardLast4}`); }
  if (receipt.paymentMethod === 'check' && txn.reference && receipt.reference && String(txn.reference) === String(receipt.reference)) {
    score += 15; reasons.push(`check #${txn.reference}`);
  }
  if (receipt.propLabel && txn.propLabel && receipt.propLabel === txn.propLabel) { score += 4; reasons.push('same property'); }
  return { score: Math.min(100, score), reasons };
}

export const confidenceOf = (score) => (score >= 85 ? 'high' : score >= 60 ? 'likely' : score >= 40 ? 'possible' : 'weak');

// ---- every unmatched receipt against every unmatched line ------------------
// Greedy best-first pairing: the strongest pair is taken first, and neither
// side is offered again. A pair is `sure` when it is high-confidence AND no
// rival comes within 15 points for either side — those are safe to accept in
// one tap ("Match all sure").
export function suggestMatches(receipts, txns, { minScore = 40 } = {}) {
  const openR = receipts.filter((r) => !r.bankTxnId && r.status !== 'rejected');
  const taken = new Set(receipts.map((r) => r.bankTxnId).filter(Boolean));
  const openT = txns.filter((t) => !taken.has(t.id) && t.receiptStatus !== 'not_needed');
  const pairs = [];
  for (const r of openR) {
    for (const t of openT) {
      const m = scoreMatch(r, t);
      if (m && m.score >= minScore) pairs.push({ receiptId: r.id, txnId: t.id, ...m });
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.receiptId.localeCompare(b.receiptId) || a.txnId.localeCompare(b.txnId));
  const bestR = new Map(), bestT = new Map();   // runner-up per side, for the "sure" test
  for (const p of pairs) {
    if (!bestR.has(p.receiptId)) bestR.set(p.receiptId, []);
    if (!bestT.has(p.txnId)) bestT.set(p.txnId, []);
    bestR.get(p.receiptId).push(p.score);
    bestT.get(p.txnId).push(p.score);
  }
  const usedR = new Set(), usedT = new Set(), out = [];
  for (const p of pairs) {
    if (usedR.has(p.receiptId) || usedT.has(p.txnId)) continue;
    usedR.add(p.receiptId); usedT.add(p.txnId);
    const rivalR = bestR.get(p.receiptId)[1] ?? -Infinity;
    const rivalT = bestT.get(p.txnId)[1] ?? -Infinity;
    const confidence = confidenceOf(p.score);
    out.push({ ...p, confidence, sure: confidence === 'high' && p.score - rivalR >= 15 && p.score - rivalT >= 15 });
  }
  return out;
}

// candidates for one receipt (the manual "find its bank line" picker)
export function candidatesFor(receipt, txns, receipts = [], { limit = 8 } = {}) {
  const taken = new Set(receipts.filter((r) => r.id !== receipt.id).map((r) => r.bankTxnId).filter(Boolean));
  return txns
    .filter((t) => !taken.has(t.id))
    .map((t) => ({ txn: t, m: scoreMatch(receipt, t) }))
    .filter((x) => x.m)
    .sort((a, b) => b.m.score - a.m.score)
    .slice(0, limit);
}

// ---- duplicates -------------------------------------------------------------
// The same file twice is certain; same vendor + amount + date is likely (a
// second photo of one receipt). Rejected receipts are out of the running.
export function duplicateKey(p) {
  const v = normVendor(p.vendor);
  return v && p.date && cents(p.amount) > 0 ? `${v}|${cents(p.amount)}|${String(p.date).slice(0, 10)}` : null;
}
export function findDuplicates(purchases) {
  const live = purchases.filter((p) => p.status !== 'rejected');
  const groups = new Map();
  const add = (key, reason, p) => {
    if (!key) return;
    const k = `${reason}:${key}`;
    if (!groups.has(k)) groups.set(k, { reason, ids: [] });
    groups.get(k).ids.push(p.id);
  };
  for (const p of live) {
    add(p.fileHash || null, 'same_file', p);
    add(duplicateKey(p), 'same_details', p);
  }
  const out = [...groups.values()].filter((g) => g.ids.length > 1);
  // a same-file group already explains its same-details twin
  const fileSets = out.filter((g) => g.reason === 'same_file').map((g) => [...g.ids].sort().join(','));
  return out.filter((g) => g.reason === 'same_file' || !fileSets.includes([...g.ids].sort().join(',')));
}
export function duplicateIdSet(purchases) {
  const s = new Set();
  for (const g of findDuplicates(purchases)) g.ids.forEach((id) => s.add(id));
  return s;
}

// ---- register lines still waiting for a receipt -----------------------------
// Money out, marked as needing one, nothing pinned to it, and older than the
// grace period (people get a few days to send it in before it is flagged).
export function missingReceipts(txns, purchases, { today, graceDays = 3 } = {}) {
  const matched = new Set(purchases.filter((p) => p.status !== 'rejected').map((p) => p.bankTxnId).filter(Boolean));
  return txns
    .filter((t) => cents(t.amount) > 0 && t.receiptStatus !== 'not_needed' && !matched.has(t.id))
    .map((t) => ({ ...t, ageDays: today ? daysBetween(t.date, today) : null }))
    .filter((t) => t.ageDays === null || t.ageDays >= graceDays)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// ---- search ---------------------------------------------------------------
// q: { text, property, vendor, gl, method, from, to, min, max, status, match }
//   match: 'matched' | 'unmatched' | '' ; status: 'pending' | 'approved' | 'rejected' | ''
export function filterReceipts(purchases, q = {}, { glName = () => '' } = {}) {
  const text = String(q.text || '').trim().toLowerCase();
  const vendor = normVendor(q.vendor || '');
  const min = q.min === '' || q.min == null ? null : Number(q.min);
  const max = q.max === '' || q.max == null ? null : Number(q.max);
  return purchases.filter((p) => {
    if (q.property && p.propLabel !== q.property) return false;
    if (q.gl && p.glAccountId !== q.gl) return false;
    if (q.method && p.paymentMethod !== q.method) return false;
    if (q.status && p.status !== q.status) return false;
    if (q.match === 'matched' && !p.bankTxnId) return false;
    if (q.match === 'unmatched' && p.bankTxnId) return false;
    if (vendor && !normVendor(p.vendor).includes(vendor)) return false;
    if (q.from && (!p.date || p.date < q.from)) return false;
    if (q.to && (!p.date || p.date > q.to)) return false;
    if (min !== null && Number.isFinite(min) && (Number(p.amount) || 0) < min) return false;
    if (max !== null && Number.isFinite(max) && (Number(p.amount) || 0) > max) return false;
    if (text) {
      const hay = [p.vendor, p.note, p.propLabel, glName(p.glAccountId), p.submittedBy, String(p.amount ?? ''),
        Number(p.amount || 0).toFixed(2), p.date].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(text)) return false;
    }
    return true;
  });
}

// ---- the monthly report -----------------------------------------------------
// Coded receipts in a month (by purchase date), as a property × GL account
// grid with totals, plus the month's register lines still missing a receipt.
// Rejected receipts are left out.
export const monthOf = (iso) => (iso ? String(iso).slice(0, 7) : '');
export function monthlyReport(purchases, txns, { month, glAccounts = [], today } = {}) {
  const glById = new Map(glAccounts.map((g) => [g.id, g]));
  const glLabel = (id) => { const g = glById.get(id); return g ? [g.number, g.name].filter(Boolean).join(' · ') : 'Uncoded'; };
  const rows = purchases.filter((p) => p.status !== 'rejected' && monthOf(p.date) === month);
  const props = new Map(), gls = new Map(), cell = new Map(), byMethod = new Map();
  let total = 0, matched = 0;
  for (const p of rows) {
    const a = cents(p.amount);
    const pr = p.propLabel || 'No property';
    const gl = glLabel(p.glAccountId);
    total += a;
    if (p.bankTxnId) matched += 1;
    props.set(pr, (props.get(pr) || 0) + a);
    gls.set(gl, (gls.get(gl) || 0) + a);
    cell.set(`${pr}\u0000${gl}`, (cell.get(`${pr}\u0000${gl}`) || 0) + a);
    const m = paymentLabel(p.paymentMethod) || 'Not stated';
    byMethod.set(m, (byMethod.get(m) || 0) + a);
  }
  const sortDesc = (map) => [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const properties = sortDesc(props).map(([name, c]) => ({ name, total: c / 100 }));
  const accounts = sortDesc(gls).map(([name, c]) => ({ name, total: c / 100 }));
  const grid = properties.map((pr) => ({
    property: pr.name,
    cells: accounts.map((gl) => (cell.get(`${pr.name}\u0000${gl.name}`) || 0) / 100),
    total: pr.total,
  }));
  const monthTxns = txns.filter((t) => monthOf(t.date) === month);
  const missing = missingReceipts(monthTxns, purchases, { today, graceDays: 0 });
  return {
    month, receipts: rows, count: rows.length, total: total / 100, matched, unmatched: rows.length - matched,
    properties, accounts, grid,
    methods: sortDesc(byMethod).map(([name, c]) => ({ name, total: c / 100 })),
    missing, missingTotal: missing.reduce((a, t) => a + cents(t.amount), 0) / 100,
    registerCount: monthTxns.filter((t) => cents(t.amount) > 0).length,
  };
}

// ---- importing a bank register export ---------------------------------------
// Accepts the rows of a CSV or Excel export (array of arrays, as SheetJS's
// sheet_to_json(header: 1) gives them): Rent Manager's bank register report,
// or the bank's own download. Finds the header row by its column names, keeps
// money going out, and fingerprints each line so a second import of the same
// file adds nothing.
const COLS = {
  date: /^(date|trans(action)?\s*date|posted?(\s*date)?|post(ing)?\s*date|check\s*date|effective\s*date)$/i,
  payee: /^(payee|pay\s*to|paid\s*to|name|vendor|payee\s*\/\s*payer|payer\s*\/\s*payee|description)$/i,
  memo: /^(memo|description|details|note|notes|comment|comments)$/i,
  amount: /^(amount|amt|transaction\s*amount|net\s*amount)$/i,
  out: /^(withdrawal|withdrawals|debit|debits|payment|payments|check|checks|money\s*out|amount\s*out|disbursement)s?$/i,
  in: /^(deposit|deposits|credit|credits|money\s*in|amount\s*in|receipt|receipts)$/i,
  reference: /^(ref(erence)?|ref\s*#|check\s*(#|no\.?|number|num)|num(ber)?|#|chk\s*#?)$/i,
  account: /^(bank|bank\s*account|account(\s*name)?)$/i,
  property: /^(property|prop|building|property\s*name)$/i,
  type: /^(type|trans(action)?\s*type|tran\s*type)$/i,
};
const clean = (v) => String(v ?? '').trim();

export function parseMoney(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = clean(v);
  if (!s) return null;
  // (12.00), -12.00, $-12.00 and 12.00- are all negative
  const neg = /^\(.*\)$/.test(s) || /^-|^\$-|-$/.test(s);
  s = s.replace(/[()$,\s]/g, '').replace(/-/g, '');
  if (!s || !/^\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  return neg ? -n : n;
}

// 'YYYY-MM-DD' from an Excel serial, a Date, ISO text or US m/d/y text
export function parseDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000) {          // Excel serial (1954…2119)
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * DAY).toISOString().slice(0, 10);
  }
  const s = clean(v);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    const mo = Number(m[1]), d = Number(m[2]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}

// FNV-1a: a short, stable fingerprint (not security — just "seen this line")
export function fingerprint(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

export function parseBankRegister(rows, { flip = false, bankAccount = '' } = {}) {
  const result = { txns: [], skipped: { deposits: 0, blank: 0, unreadable: 0 }, header: null, columns: {} };
  if (!Array.isArray(rows) || !rows.length) return { ...result, error: 'The file is empty.' };
  // header: the first row (within the first 15) naming a date AND an amount-ish column
  let h = -1, cols = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = (rows[i] || []).map(clean);
    const find = (re, avoid = []) => cells.findIndex((c, j) => re.test(c) && !avoid.includes(j));
    const date = find(COLS.date);
    const amount = find(COLS.amount), out = find(COLS.out), inn = find(COLS.in);
    if (date >= 0 && (amount >= 0 || out >= 0)) {
      h = i;
      const payee = find(COLS.payee);
      cols = {
        date, amount, out, in: inn, payee,
        memo: find(COLS.memo, [payee]), reference: find(COLS.reference),
        account: find(COLS.account), property: find(COLS.property), type: find(COLS.type),
      };
      break;
    }
  }
  if (h < 0) return { ...result, error: 'Could not find the header row: the file needs a Date column and an Amount (or Withdrawal / Debit) column.' };
  result.header = h; result.columns = cols;
  const at = (row, j) => (j >= 0 ? row[j] : undefined);
  const singleColumn = cols.out < 0;
  const body = rows.slice(h + 1);
  // single signed column: bank downloads show money out as negative. If the
  // file has no negatives at all, every line is a payment (RM's register).
  const anyNegative = singleColumn && body.some((r) => (parseMoney(at(r, cols.amount)) ?? 0) < 0);
  const seen = new Map();
  for (const row of body) {
    if (!row || row.every((c) => clean(c) === '')) { result.skipped.blank++; continue; }
    const date = parseDate(at(row, cols.date));
    let out;
    if (!singleColumn) {
      const o = parseMoney(at(row, cols.out));
      const i = cols.in >= 0 ? parseMoney(at(row, cols.in)) : null;
      out = o ? Math.abs(o) : i ? -Math.abs(i) : null;
    } else {
      const a = parseMoney(at(row, cols.amount));
      out = a == null ? null : anyNegative ? -a : a;
      const type = clean(at(row, cols.type));
      if (!anyNegative && /deposit|credit|receipt|transfer\s*in/i.test(type)) out = -Math.abs(a);
    }
    if (flip && out != null) out = -out;
    if (!date || out == null) {
      // a totals or balance line carries no date; anything else is unreadable
      if (/total|balance/i.test(row.map(clean).join(' '))) result.skipped.blank++;
      else result.skipped.unreadable++;
      continue;
    }
    if (out <= 0) { result.skipped.deposits++; continue; }
    const t = {
      date,
      amount: Math.round(out * 100) / 100,
      payee: clean(at(row, cols.payee)) || null,
      memo: cols.memo >= 0 ? clean(at(row, cols.memo)) || null : null,
      reference: clean(at(row, cols.reference)) || null,
      bankAccount: clean(at(row, cols.account)) || bankAccount || null,
      propLabel: clean(at(row, cols.property)) || null,
      txnType: clean(at(row, cols.type)) || null,
    };
    // identical lines on one day (two $4.99 charges) stay two lines
    const base = [t.date, t.amount.toFixed(2), normVendor(t.payee), t.reference || '', t.bankAccount || '', normVendor(t.memo)].join('|');
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    t.externalId = `imp_${fingerprint(`${base}|${n}`)}`;
    result.txns.push(t);
  }
  return result;
}

// map a register line's property text onto the workspace's buildings
export function matchPropertyLabel(text, properties) {
  const t = vendorTokens(text).join(' ');
  if (!t) return null;
  const exact = properties.find((p) => vendorTokens(p.name).join(' ') === t);
  if (exact) return exact.name;
  const num = (s) => (String(s).match(/\d+/) || [])[0];
  const n = num(text);
  const hits = properties.filter((p) => {
    const pn = vendorTokens(p.name).join(' ');
    return (n && num(p.name) === n && pn.split(' ').some((w) => w.length > 3 && t.includes(w))) || (pn.length > 5 && t.includes(pn));
  });
  return hits.length === 1 ? hits[0].name : null;
}

// ---- a pasted chart of accounts ----------------------------------------------
// "6410 Repairs - General", "6410,Repairs - General", "6410<TAB>Repairs - General", or a bare name
export function parseGlList(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    let m = /^([\w.-]+)\s*[,\t;]\s*(.+?)(?:\s*[,\t;]\s*(\w[\w ]*))?$/.exec(l);
    if (m && /\d/.test(m[1])) return { number: m[1], name: m[2].trim(), type: m[3] || 'Expense' };
    m = /^(\d[\d.-]*)\s+(.+)$/.exec(l);
    if (m) return { number: m[1], name: m[2].trim(), type: 'Expense' };
    return { number: '', name: l, type: 'Expense' };
  }).filter((r) => r.name && !(!r.number && /^(name|number|no\.?|acct|account|gl\b|description)/i.test(r.name)));
}
