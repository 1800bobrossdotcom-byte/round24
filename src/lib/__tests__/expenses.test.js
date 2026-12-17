import { describe, it, expect } from 'vitest';
import {
  vendorTokens, vendorSimilarity, scoreMatch, suggestMatches, candidatesFor, findDuplicates, duplicateIdSet,
  missingReceipts, filterReceipts, monthlyReport, parseBankRegister, parseMoney, parseDate, matchPropertyLabel,
  daysBetween, parseGlList,
} from '../expenses.js';

const R = (o) => ({ id: o.id, vendor: 'Home Depot', amount: 84.17, date: '2026-12-02', status: 'pending', ...o });
const T = (o) => ({ id: o.id, date: '2026-12-03', amount: 84.17, payee: 'POS DEBIT THE HOME DEPOT #1234 ROCHESTER NY', receiptStatus: 'needed', ...o });

describe('vendor names', () => {
  it('strips card-network noise, store numbers and apostrophes', () => {
    expect(vendorTokens("POS DEBIT LOWE'S #00123 HENRIETTA NY")).toEqual(['lowes', 'henrietta', 'ny']);
    expect(vendorTokens('The Home Depot, Inc.')).toEqual(['home', 'depot']);
  });
  it('a receipt vendor named inside a bank line scores 1', () => {
    expect(vendorSimilarity('The Home Depot', 'POS DEBIT THE HOME DEPOT #1234 ROCHESTER NY')).toBe(1);
    expect(vendorSimilarity("Lowe's", 'CHECKCARD 1203 LOWES #00123')).toBe(1);
  });
  it('unrelated vendors score 0', () => {
    expect(vendorSimilarity('Ferguson', 'POS DEBIT HOME DEPOT')).toBe(0);
    expect(vendorSimilarity('', 'HOME DEPOT')).toBe(0);
  });
});

describe('scoreMatch', () => {
  it('same amount, next day, vendor on the line → high', () => {
    const m = scoreMatch(R({ id: 'r' }), T({ id: 't' }));
    expect(m.score).toBe(100);
    expect(m.reasons).toContain('same amount');
    expect(m.reasons).toContain('posted next day');
  });
  it('different money is never a match', () => {
    expect(scoreMatch(R({ id: 'r' }), T({ id: 't', amount: 95.0 }))).toBeNull();
  });
  it('a small difference (fuel pre-auth, tip) is still offered, lower', () => {
    const m = scoreMatch(R({ id: 'r', amount: 60.0 }), T({ id: 't', amount: 60.5 }));
    expect(m).not.toBeNull();
    expect(m.reasons[0]).toBe('amount differs by $0.50');
    expect(m.score).toBeLessThan(85);
  });
  it('too far apart in time is not a match', () => {
    expect(scoreMatch(R({ id: 'r' }), T({ id: 't', date: '2026-12-20' }))).toBeNull();
    expect(scoreMatch(R({ id: 'r' }), T({ id: 't', date: '2026-11-25' }))).toBeNull();
  });
  it('cash never matches the register', () => {
    expect(scoreMatch(R({ id: 'r', paymentMethod: 'cash' }), T({ id: 't' }))).toBeNull();
  });
  it('card last 4 on the bank line adds weight', () => {
    const a = scoreMatch(R({ id: 'r', vendor: 'Ferguson' }), T({ id: 't', payee: 'DEBIT CARD PURCHASE XXXX4471', memo: 'MERCHANT 8812' }));
    const b = scoreMatch(R({ id: 'r', vendor: 'Ferguson', cardLast4: '4471' }), T({ id: 't', payee: 'DEBIT CARD PURCHASE XXXX4471', memo: 'MERCHANT 8812' }));
    const c = scoreMatch(R({ id: 'r', vendor: 'Ferguson', cardLast4: '4471' }), T({ id: 't', payee: 'REF 12344712', memo: '' }));
    expect(c.reasons).not.toContain('card ••4471');
    expect(b.score).toBeGreaterThan(a.score);
    expect(b.reasons).toContain('card ••4471');
  });
});

describe('suggestMatches', () => {
  it('pairs each receipt with its own line, best first, and marks unambiguous ones sure', () => {
    const receipts = [
      R({ id: 'r1' }),
      R({ id: 'r2', vendor: 'Ferguson', amount: 318, date: '2026-12-01' }),
      R({ id: 'r3', vendor: 'Sherwin-Williams', amount: 41.9, date: '2026-12-04', bankTxnId: 'old' }),  // already matched
    ];
    const txns = [
      T({ id: 't1' }),
      T({ id: 't2', amount: 318, date: '2026-12-02', payee: 'FERGUSON ENT #43' }),
      T({ id: 't3', amount: 12.5, payee: 'SUNOCO' }),
    ];
    const s = suggestMatches(receipts, txns);
    expect(s.map((x) => [x.receiptId, x.txnId])).toEqual([['r1', 't1'], ['r2', 't2']]);
    expect(s.every((x) => x.sure)).toBe(true);
  });
  it('two identical charges are suggested but not "sure"', () => {
    const receipts = [R({ id: 'r1' })];
    const txns = [T({ id: 't1' }), T({ id: 't2' })];
    const [s] = suggestMatches(receipts, txns);
    expect(s.confidence).toBe('high');
    expect(s.sure).toBe(false);
  });
  it('lines already holding a receipt, or marked not needed, are not offered', () => {
    const receipts = [R({ id: 'r1' }), R({ id: 'r0', bankTxnId: 't1' })];
    const txns = [T({ id: 't1' }), T({ id: 't2', receiptStatus: 'not_needed' })];
    expect(suggestMatches(receipts, txns)).toEqual([]);
  });
  it('candidatesFor ranks lines for one receipt', () => {
    const c = candidatesFor(R({ id: 'r1' }), [T({ id: 'far', date: '2026-12-09' }), T({ id: 'near' })]);
    expect(c.map((x) => x.txn.id)).toEqual(['near', 'far']);
  });
});

describe('duplicates', () => {
  it('same file, and same vendor + amount + date, are caught; rejected ones are not', () => {
    const list = [
      R({ id: 'a', fileHash: 'h1' }),
      R({ id: 'b', fileHash: 'h1' }),                                  // same file
      R({ id: 'c', vendor: 'THE HOME DEPOT', fileHash: 'h2', date: '2026-12-05' }),
      R({ id: 'd', vendor: 'Home Depot #22', fileHash: 'h3', date: '2026-12-05' }),   // same details
      R({ id: 'e', fileHash: 'h1', status: 'rejected' }),
    ];
    const g = findDuplicates(list);
    expect(g).toContainEqual({ reason: 'same_file', ids: ['a', 'b'] });
    expect(g).toContainEqual({ reason: 'same_details', ids: ['c', 'd'] });
    expect(g.some((x) => x.ids.includes('e'))).toBe(false);
    // a+b are also same-details twins; that group is not reported twice
    expect(g.filter((x) => x.ids.includes('a')).length).toBe(1);
    expect([...duplicateIdSet(list)].sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('missingReceipts', () => {
  const txns = [
    T({ id: 'old', date: '2026-12-01' }),
    T({ id: 'fresh', date: '2026-12-16' }),
    T({ id: 'skip', date: '2026-12-01', receiptStatus: 'not_needed' }),
    T({ id: 'has', date: '2026-12-01' }),
    T({ id: 'deposit', date: '2026-12-01', amount: -500 }),
  ];
  it('flags money out with no receipt after the grace period', () => {
    const m = missingReceipts(txns, [R({ id: 'r', bankTxnId: 'has' })], { today: '2026-12-17', graceDays: 3 });
    expect(m.map((t) => t.id)).toEqual(['old']);
    expect(m[0].ageDays).toBe(16);
  });
  it('a rejected receipt does not count as the receipt', () => {
    const m = missingReceipts(txns, [R({ id: 'r', bankTxnId: 'has', status: 'rejected' })], { today: '2026-12-17' });
    expect(m.map((t) => t.id)).toEqual(['old', 'has']);
  });
});

describe('filterReceipts', () => {
  const list = [
    R({ id: '1', propLabel: '301 Central Avenue', glAccountId: 'g1', paymentMethod: 'debit', bankTxnId: 't' }),
    R({ id: '2', vendor: 'Ferguson', amount: 318, date: '2026-11-20', propLabel: 'Water Street', glAccountId: 'g2', paymentMethod: 'credit' }),
    R({ id: '3', vendor: 'Sunoco', amount: 40, date: '2026-12-10', propLabel: 'Water Street', status: 'approved' }),
  ];
  const ids = (q) => filterReceipts(list, q, { glName: (id) => ({ g1: 'Repairs', g2: 'Plumbing' }[id] || '') }).map((p) => p.id);
  it('by property, vendor, GL, method, status and match', () => {
    expect(ids({ property: 'Water Street' })).toEqual(['2', '3']);
    expect(ids({ vendor: 'home depot' })).toEqual(['1']);
    expect(ids({ gl: 'g2' })).toEqual(['2']);
    expect(ids({ method: 'debit' })).toEqual(['1']);
    expect(ids({ status: 'approved' })).toEqual(['3']);
    expect(ids({ match: 'unmatched' })).toEqual(['2', '3']);
  });
  it('by date range and amount range', () => {
    expect(ids({ from: '2026-12-01', to: '2026-12-31' })).toEqual(['1', '3']);
    expect(ids({ min: 50, max: 100 })).toEqual(['1']);
    expect(ids({ min: '', max: '' })).toEqual(['1', '2', '3']);
  });
  it('free text reaches the GL name and the amount', () => {
    expect(ids({ text: 'plumbing' })).toEqual(['2']);
    expect(ids({ text: '84.17' })).toEqual(['1']);
  });
});

describe('monthlyReport', () => {
  const gl = [{ id: 'g1', number: '6420', name: 'Repairs' }, { id: 'g2', number: '6430', name: 'Plumbing' }];
  const list = [
    R({ id: '1', amount: 100, propLabel: 'A', glAccountId: 'g1', paymentMethod: 'debit', bankTxnId: 't1' }),
    R({ id: '2', amount: 50.25, propLabel: 'A', glAccountId: 'g2', paymentMethod: 'debit' }),
    R({ id: '3', amount: 20, propLabel: 'B', glAccountId: 'g1', paymentMethod: 'credit' }),
    R({ id: '4', amount: 999, propLabel: 'B', status: 'rejected' }),
    R({ id: '5', amount: 7, propLabel: 'B', date: '2026-11-30' }),
  ];
  const txns = [T({ id: 't1', amount: 100 }), T({ id: 't9', amount: 12.5, payee: 'SUNOCO' }), T({ id: 'tx', date: '2026-11-03', amount: 9 })];
  const r = monthlyReport(list, txns, { month: '2026-12', glAccounts: gl, today: '2026-12-17' });
  it('totals by property and by GL reconcile to the grand total', () => {
    expect(r.count).toBe(3);
    expect(r.total).toBe(170.25);
    expect(r.properties).toEqual([{ name: 'A', total: 150.25 }, { name: 'B', total: 20 }]);
    expect(r.accounts).toEqual([{ name: '6420 · Repairs', total: 120 }, { name: '6430 · Plumbing', total: 50.25 }]);
    expect(r.grid).toEqual([
      { property: 'A', cells: [100, 50.25], total: 150.25 },
      { property: 'B', cells: [20, 0], total: 20 },
    ]);
    const sum = r.grid.reduce((a, row) => a + row.cells.reduce((x, y) => x + y, 0), 0);
    expect(Math.round(sum * 100) / 100).toBe(r.total);
  });
  it('counts matches and lists the month’s register lines still missing a receipt', () => {
    expect(r.matched).toBe(1);
    expect(r.unmatched).toBe(2);
    expect(r.missing.map((t) => t.id)).toEqual(['t9']);
    expect(r.missingTotal).toBe(12.5);
    expect(r.methods).toEqual([{ name: 'Debit card', total: 150.25 }, { name: 'Credit card', total: 20 }]);
  });
});

describe('parsing a register export', () => {
  it('money and dates in the shapes exports use', () => {
    expect(parseMoney('$1,234.56')).toBe(1234.56);
    expect(parseMoney('(12.00)')).toBe(-12);
    expect(parseMoney('-8.5')).toBe(-8.5);
    expect(parseMoney('12.00-')).toBe(-12);
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('n/a')).toBeNull();
    expect(parseDate('12/3/26')).toBe('2026-12-03');
    expect(parseDate('2026-12-03')).toBe('2026-12-03');
    expect(parseDate(46359)).toBe('2026-12-03');            // Excel serial
    expect(parseDate('13/45/2026')).toBeNull();
    expect(daysBetween('2026-12-01', '2026-12-03')).toBe(2);
  });

  it('Rent Manager-style register: withdrawal and deposit columns, header below a title', () => {
    const rows = [
      ['Evolution24 Properties'], ['Bank Register — Operating'], [],
      ['Date', 'Type', 'Check #', 'Payee', 'Memo', 'Property', 'Withdrawal', 'Deposit', 'Balance'],
      ['12/02/2026', 'Debit', '', 'THE HOME DEPOT #1234', 'POS 1202', '301 Central Avenue', '84.17', '', '10,000.00'],
      ['12/02/2026', 'Deposit', '', 'Rent', '', '', '', '1,200.00', '11,200.00'],
      ['12/03/2026', 'Check', '1043', 'Ferguson', '', 'Water Street', '$318.00', '', '10,882.00'],
      ['', '', '', '', '', '', '', 'Total', '10,882.00'],
    ];
    const r = parseBankRegister(rows, { bankAccount: 'Operating' });
    expect(r.error).toBeUndefined();
    expect(r.header).toBe(3);
    expect(r.txns).toHaveLength(2);
    expect(r.txns[0]).toMatchObject({ date: '2026-12-02', amount: 84.17, payee: 'THE HOME DEPOT #1234', memo: 'POS 1202', propLabel: '301 Central Avenue', txnType: 'Debit', bankAccount: 'Operating' });
    expect(r.txns[1]).toMatchObject({ amount: 318, reference: '1043' });
    expect(r.skipped).toEqual({ deposits: 1, blank: 1, unreadable: 0 });
  });

  it('bank download: one signed amount column, negatives are money out', () => {
    const rows = [
      ['Posting Date', 'Description', 'Amount'],
      ['12/04/2026', 'DEBIT CARD PURCHASE LOWES #00123', '-41.90'],
      ['12/04/2026', 'ONLINE TRANSFER FROM SAVINGS', '500.00'],
    ];
    const r = parseBankRegister(rows);
    expect(r.txns).toHaveLength(1);
    expect(r.txns[0]).toMatchObject({ amount: 41.9, payee: 'DEBIT CARD PURCHASE LOWES #00123' });
    expect(r.skipped.deposits).toBe(1);
  });

  it('a second import of the same file fingerprints identically; twin charges stay two', () => {
    const rows = [['Date', 'Payee', 'Amount'], ['12/05/2026', 'SUNOCO', '4.99'], ['12/05/2026', 'SUNOCO', '4.99']];
    const a = parseBankRegister(rows), b = parseBankRegister(rows);
    expect(a.txns.map((t) => t.externalId)).toEqual(b.txns.map((t) => t.externalId));
    expect(new Set(a.txns.map((t) => t.externalId)).size).toBe(2);
  });

  it('flip reverses the sign convention', () => {
    const rows = [['Date', 'Payee', 'Amount'], ['12/05/2026', 'SUNOCO', '-4.99']];
    expect(parseBankRegister(rows, { flip: true }).txns).toHaveLength(0);
  });

  it('no header → a plain error', () => {
    expect(parseBankRegister([['foo', 'bar'], [1, 2]]).error).toMatch(/header row/);
    expect(parseBankRegister([]).error).toMatch(/empty/);
  });

  it('register property text maps to a building', () => {
    const props = [{ name: '301 Central Avenue' }, { name: 'Water Street' }, { name: '145 South Fitzhugh' }];
    expect(matchPropertyLabel('301 Central Avenue', props)).toBe('301 Central Avenue');
    expect(matchPropertyLabel('301 CENTRAL AVE', props)).toBe('301 Central Avenue');
    expect(matchPropertyLabel('168-176 N Water St', props)).toBeNull();
    expect(matchPropertyLabel('', props)).toBeNull();
  });
});

describe('parseGlList', () => {
  it('reads tab, comma and space separated charts of accounts, skipping a header', () => {
    const rows = parseGlList('Number\tName\n6410\tRepairs - General\n6420, Repairs - Plumbing, Expense\n6610 Vehicle - Fuel\nMisc supplies\n');
    expect(rows).toEqual([
      { number: '6410', name: 'Repairs - General', type: 'Expense' },
      { number: '6420', name: 'Repairs - Plumbing', type: 'Expense' },
      { number: '6610', name: 'Vehicle - Fuel', type: 'Expense' },
      { number: '', name: 'Misc supplies', type: 'Expense' },
    ]);
  });
  it('keeps dotted and dashed account numbers', () => {
    expect(parseGlList('6410.10\tRepairs - Roof')[0]).toMatchObject({ number: '6410.10', name: 'Repairs - Roof' });
    expect(parseGlList('6410-2 Paint')[0]).toMatchObject({ number: '6410-2', name: 'Paint' });
  });
});
