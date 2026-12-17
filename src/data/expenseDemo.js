// Demo-mode chart of accounts and bank register, so the Reconcile view has
// something true to show without a backend: three of the sample receipts have
// their bank line (posted a day or two later, in a bank's shouting caps), a few
// lines are still waiting for a receipt, and a bank fee needs none.
// Dated relative to today, like the rest of the demo.
import { localISO } from '../lib/dates.js';

export const DEMO_GL_ACCOUNTS = [
  { id: 'gl_6410', number: '6410', name: 'Repairs - General', type: 'Expense', active: true },
  { id: 'gl_6420', number: '6420', name: 'Repairs - Plumbing', type: 'Expense', active: true },
  { id: 'gl_6430', number: '6430', name: 'Repairs - Electrical', type: 'Expense', active: true },
  { id: 'gl_6440', number: '6440', name: 'Repairs - HVAC', type: 'Expense', active: true },
  { id: 'gl_6450', number: '6450', name: 'Turnover - Paint & Supplies', type: 'Expense', active: true },
  { id: 'gl_6460', number: '6460', name: 'Appliances', type: 'Expense', active: true },
  { id: 'gl_6510', number: '6510', name: 'Supplies - Cleaning', type: 'Expense', active: true },
  { id: 'gl_6610', number: '6610', name: 'Vehicle - Fuel', type: 'Expense', active: true },
  { id: 'gl_6710', number: '6710', name: 'Safety & Life Safety', type: 'Expense', active: true },
  { id: 'gl_6910', number: '6910', name: 'Bank Charges', type: 'Expense', active: true },
];

// how the sample receipts are coded (by vendor), for the demo seed
export const DEMO_CODING = {
  'Home Depot': { glAccountId: 'gl_6420', paymentMethod: 'debit', cardLast4: '4471' },
  'Sherwin-Williams': { glAccountId: 'gl_6450', paymentMethod: 'debit', cardLast4: '4471' },
  Ferguson: { glAccountId: 'gl_6440', paymentMethod: 'debit', cardLast4: '0932' },
  "Lowe's": { glAccountId: 'gl_6460', paymentMethod: 'credit', cardLast4: '7710' },
  Grainger: { glAccountId: 'gl_6710', paymentMethod: 'debit', cardLast4: '0932' },
};

const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return localISO(d); };

export function buildDemoBankTxns() {
  const T = (id, daysAgo, amount, payee, extra = {}) => ({
    id, source: 'import', externalId: id, bankAccount: 'Operating ••2210', date: ago(daysAgo), amount, payee,
    memo: '', reference: '', txnType: 'Debit', propLabel: '', glAccountId: null, receiptStatus: 'needed', note: '', ...extra,
  });
  return [
    // the sample receipts' own lines (receipts are dated today, -1d, -2d…)
    T('btx_demo_1', 0, 77.88, 'POS DEBIT THE HOME DEPOT #1243 ROCHESTER NY', { memo: 'CARD 4471' }),
    T('btx_demo_2', 0, 112.07, 'DEBIT CARD PURCHASE SHERWIN-WILLIAMS #3318', { memo: 'XXXX4471' }),
    T('btx_demo_3', 1, 318.0, 'CHECKCARD FERGUSON ENT #43 HENRIETTA NY', { memo: 'XXXX0932' }),
    // still waiting for a receipt
    T('btx_demo_4', 6, 58.41, 'POS DEBIT SUNOCO 0812 ROCHESTER NY', { memo: 'CARD 0932' }),
    T('btx_demo_5', 9, 134.62, 'DEBIT CARD PURCHASE AMAZON MKTPL*2K4', { memo: 'XXXX4471' }),
    T('btx_demo_6', 12, 23.95, 'POS DEBIT ACE HARDWARE OF PITTSFORD', { memo: 'CARD 4471', receiptStatus: 'requested', note: 'Asked the tech for it' }),
    T('btx_demo_7', 14, 1250.0, 'CHECK 1043', { txnType: 'Check', reference: '1043', payee: 'Kowalski Mechanical LLC' }),
    // no receipt needed
    T('btx_demo_8', 15, 12.0, 'MONTHLY SERVICE FEE', { txnType: 'Fee', receiptStatus: 'not_needed', glAccountId: 'gl_6910' }),
  ];
}
