# Receipts and bank-register reconciliation

Rent Manager stays the books. Its bank register already holds every debit-card, check and
ACH line, brought in by Bank Sync. What it lacks is the receipt: Rent Manager takes an
attachment on a credit-card transaction but not on a debit-card one. Round24 fills that gap
without entering anything twice:

1. **The crew sends the receipt** from their phone (Receipts / Purchases): a photo or a PDF.
   Claude reads the vendor, date, total, card last 4 and how it was paid. The person picks the
   property and the expense category (GL account); a registered card fills in the property and
   whether it is debit or credit.
2. **Round24 checks for a duplicate** as the form fills: the same file (SHA-256 of the photo or
   PDF) is certain; the same vendor, amount and date is likely. A crew member is warned about a
   receipt someone else already sent without being able to see other people's receipts
   (`purchase_duplicates()`).
3. **The office matches it** (Reconcile) to the line already in the bank register. A receipt is
   *pinned* to the register line; no second expense is created anywhere.
4. **The office chases what is missing**: register lines with no receipt, how old each is, and
   one tap to mark one *requested* or *no receipt needed*, or to upload the receipt they have.
5. **The month closes** with a report by property and GL account (Excel with live formulas, or a
   printable PDF), listing every receipt and the register lines still without one.

The original image is kept in the private `receipts` storage bucket, under the workspace's id,
and opened or downloaded through a one-hour signed link: from the receipt row, from Reconcile's
search, at any time.

## What maps to what

| Asked for | Where |
|---|---|
| Upload from a phone: photo, image or PDF | Receipts (crew) |
| Auto-capture vendor, date, total | `receipt-ocr` (Claude vision, forced tool) |
| Assign a property | Receipts; a registered card files it automatically |
| GL account / expense category | Receipts (crew pick from the active list); Reconcile → All receipts (office recode) |
| Payment method: debit, credit, check, ACH, cash | Receipts (read from the tender line, or the card's kind); recode in Reconcile |
| Secure storage, view and download the original | private bucket, signed links; "receipt" and ⬇ on every row |
| Match to the existing bank transaction, no duplicate expense | Reconcile → To match (suggested + "Match all sure", or pick the line by hand) |
| Several employee logins | existing Round24 roles: tech (crew), manager, admin |
| Central dashboard: receipts and unmatched transactions | Reconcile (KPIs + tabs) |
| Flag transactions missing receipts | Reconcile → Missing receipts (age in days, requested, not needed) |
| Search by property, vendor, date, amount, GL | Reconcile → All receipts (+ method, matched, status, duplicates) |
| Duplicate receipt detection | on upload (file hash + details), and a *possible duplicate* tag on both copies |
| Monthly report by property and category | Reconcile → Monthly report |
| Export to Excel or PDF | Monthly report (both); All receipts (Excel) |

## Matching rules (`src/lib/expenses.js`, unit-tested)

A receipt and a register line can only be the same money when the amount is the same to the cent,
or within 1% / $1 (a fuel pre-authorisation, a tip), and the bank date is from 3 days before to
10 days after the receipt. Within that, the score adds up: same amount 50 (close 25), date 30 for
same/next day down to 4 for a week+, the vendor named on the bank line up to 20 (after stripping
"POS DEBIT", store numbers and the like), the card's last 4 in the memo 8, a matching check number
15, the same property 4. Cash never matches. Pairs are taken best-first; a pair is *sure* when it
scores 85+ and nothing else comes within 15 points for either side. Only sure pairs are matched by
"Match all sure"; everything else is a suggestion the office confirms.

## Getting the bank register in

- **Import** (works today): in Rent Manager run the bank register report for the account and save
  it as CSV or Excel, or download the account's activity from the bank. Reconcile → Bank register
  & GL → drop the file. The header row is found by its column names (Date / Posting Date, Payee or
  Description, Amount or Withdrawal/Deposit, Check #, Memo, Property); deposits, totals and blank
  lines are skipped. Each line is fingerprinted, so importing an overlapping file again adds only
  the new lines.
- **Pull from Rent Manager** (`rm-sync`, `what: 'gl'` and `what: 'bank'`): read-only, with the
  Rent Manager credentials kept in Supabase secrets. The chart of accounts comes from
  `/GLAccounts`. For the register the function reads the resource named by
  `CALIPER_RM_BANK_RESOURCE` (default `Checks`), since a date, and maps it with fallbacks for RM's
  usual field names. **Before relying on it**, open the RM API test client with the API user and
  confirm which resource holds the bank register lines Bank Sync creates (card and ACH lines as
  well as checks) and their field names; adjust `mapTxn` in `supabase/functions/rm-sync/index.ts`
  if they differ. Until then, the import is the dependable path. RM-pulled lines refresh their own
  fields on every pull; the office's status, note and the match are kept.

## Setup

1. Apply `supabase/migrations/0058_expense_reconciliation.sql` (GL accounts, bank register,
   receipt coding and matching, the duplicate check).
2. Deploy the changed functions: `supabase functions deploy receipt-ocr rm-sync`.
3. Reconcile → Bank register & GL: pull or paste the GL accounts, hide the ones crews shouldn't
   pick, and import the register.
4. Purchases → Property cards: add each card with its building and whether it is debit or credit.

Without 0058 everything still saves as before; the coding fields are dropped on insert and
Reconcile says the migration is missing.
