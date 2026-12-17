-- ============================================================
-- Round24 — schema v58: receipts reconcile against the bank register.
--
-- Rent Manager (or whatever accounting system a workspace runs) stays the
-- books. Round24 collects the receipt, codes it (property, GL account,
-- payment method) and pins it to the transaction already in the bank
-- register, so nothing is entered twice and every debit-card line has its
-- receipt beside it.
--
--   gl_accounts        the chart of accounts, pulled from Rent Manager or added
--                      by hand. Members read it (crew can code a receipt);
--                      staff manage it.
--   bank_transactions  the bank register: imported from a Rent Manager export,
--                      pulled by rm-sync, or added by hand. Staff only — it is
--                      the company's money.
--   purchases          + gl_account_id, payment_method, card_last4, file_hash
--                      (duplicate detection) and bank_txn_id (the match).
--   property_cards     + kind: debit or credit, so a recognised card fills in
--                      the payment method as well as the building.
--   purchase_duplicates()  lets anyone submitting a receipt ask "has this one
--                      already been sent in?" across the whole workspace,
--                      without being able to read other people's receipts.
-- ============================================================

-- ---- chart of accounts ----
create table if not exists gl_accounts (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references orgs(id) on delete cascade,
  number        text,                          -- e.g. "6420"
  name          text not null,                 -- e.g. "Repairs - Plumbing"
  type          text,                          -- Expense, Asset… as the source calls it
  active        boolean not null default true,
  external_src  text not null default 'native', -- native | rm | import
  external_id   text,
  created_at    timestamptz not null default now()
);
create unique index if not exists gl_org_ext on gl_accounts(org_id, external_src, external_id);
create index if not exists gl_org on gl_accounts(org_id, active);
alter table gl_accounts enable row level security;
drop policy if exists gl_staff on gl_accounts;
create policy gl_staff on gl_accounts for all
  using (is_org_staff(org_id)) with check (is_org_staff(org_id));
drop policy if exists gl_read on gl_accounts;
create policy gl_read on gl_accounts for select
  using (org_id in (select current_user_orgs()));

-- ---- the bank register ----
create table if not exists bank_transactions (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references orgs(id) on delete cascade,
  source         text not null default 'import' check (source in ('rm', 'import', 'manual')),
  external_id    text not null,                -- RM's id, or a fingerprint of the imported row
  bank_account   text,                         -- the account's name in the register
  txn_date       date not null,
  amount         numeric(12,2) not null,       -- positive = money out (an expense)
  payee          text,
  memo           text,
  reference      text,                         -- check number / reference
  txn_type       text,                         -- Check, Debit, ACH, Bill payment… as the register says
  property_label text,
  gl_account_id  uuid references gl_accounts(id) on delete set null,
  receipt_status text not null default 'needed'
                 check (receipt_status in ('needed', 'not_needed', 'requested')),
  note           text,
  imported_at    timestamptz not null default now(),
  unique (org_id, source, external_id)
);
create index if not exists btx_org_date on bank_transactions(org_id, txn_date desc);
alter table bank_transactions enable row level security;
drop policy if exists btx_staff on bank_transactions;
create policy btx_staff on bank_transactions for all
  using (is_org_staff(org_id)) with check (is_org_staff(org_id));

-- ---- receipts: coding + the match ----
alter table purchases add column if not exists gl_account_id uuid references gl_accounts(id) on delete set null;
alter table purchases add column if not exists payment_method text;
alter table purchases add column if not exists card_last4 text;
alter table purchases add column if not exists file_hash text;
alter table purchases add column if not exists bank_txn_id uuid references bank_transactions(id) on delete set null;
alter table purchases add column if not exists matched_at timestamptz;
alter table purchases add column if not exists matched_by uuid references auth.users(id) on delete set null;
do $$ begin
  alter table purchases add constraint pur_payment_method
    check (payment_method is null or payment_method in ('debit', 'credit', 'check', 'ach', 'cash'));
exception when duplicate_object then null; end $$;
create index if not exists pur_org_hash on purchases(org_id, file_hash) where file_hash is not null;
create index if not exists pur_bank_txn on purchases(bank_txn_id) where bank_txn_id is not null;

alter table property_cards add column if not exists kind text;
do $$ begin
  alter table property_cards add constraint pc_kind check (kind is null or kind in ('debit', 'credit'));
exception when duplicate_object then null; end $$;

-- ---- duplicate check, workspace-wide ----
-- Crew read only their own purchases (RLS), so a receipt someone else already
-- sent in would be invisible to them. This answers the question without
-- exposing the other receipt: when, how much, where, and who sent it.
-- Same file (by its SHA-256) is a certain duplicate; same vendor, amount and
-- date is a likely one.
create or replace function purchase_duplicates(
  p_org uuid, p_hash text, p_vendor text, p_amount numeric, p_date date
) returns table(id uuid, reason text, vendor text, amount numeric, purchase_date date, submitted_by text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id,
         case when p_hash is not null and p.file_hash = p_hash then 'same_file' else 'same_details' end,
         p.vendor, p.amount, p.purchase_date, p.submitted_by_label, p.created_at
  from purchases p
  where p.org_id = p_org
    and p_org in (select current_user_orgs())
    and p.status <> 'rejected'
    and (
      (p_hash is not null and p.file_hash = p_hash)
      or (p_amount is not null and p_date is not null
          and p.amount = p_amount
          and coalesce(p.purchase_date, p.created_at::date) = p_date
          and lower(regexp_replace(coalesce(p.vendor, ''), '[^a-z0-9]', '', 'gi'))
            = lower(regexp_replace(coalesce(p_vendor, ''), '[^a-z0-9]', '', 'gi')))
    )
  order by p.created_at desc
  limit 5;
$$;
grant execute on function purchase_duplicates(uuid, text, text, numeric, date) to authenticated;

-- bookkeeping for the bank-register pull, beside the properties sync
alter table rm_connections add column if not exists last_bank_sync_at timestamptz;
alter table rm_connections add column if not exists last_bank_sync_summary jsonb;
