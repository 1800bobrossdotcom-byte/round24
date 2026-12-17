-- ============================================================
-- Round24 — schema v59: timers land on Google Sheets timecards.
--
-- A workspace that keeps its pay logs (timecards) in Google Sheets runs a
-- small Apps Script web app beside them (for Evolution24:
-- evolution24.net/tools/pay-log/Timecards.gs). When a crew member stops a
-- timer, or edits or deletes an entry, the timecard-push function sends that
-- person's whole day — hours per property — to the script, which writes it
-- into the day's row of their pay log. Re-sending a day rewrites the same
-- slots, so it is safe to retry; hours typed into the sheet by hand are never
-- touched.
--
--   timecard_config  the script's address and token. No policies: only the
--                    service role (the edge function) reads it; staff set it
--                    with set_timecard_config() and see only whether it is set.
--   timecard_links   which pay log is whose (operator → the sheet's file id).
--   timecard_days    the outcome of the last push for each person's day:
--                    shown beside the entry, so nobody wonders if it got there.
-- Setup: docs/TIMECARDS-SETUP.md.
-- ============================================================

create table if not exists timecard_config (
  org_id     uuid primary key references orgs(id) on delete cascade,
  url        text not null,
  token      text not null,
  enabled    boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table timecard_config enable row level security;   -- and no policies

create or replace function set_timecard_config(p_org uuid, p_url text, p_token text, p_enabled boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_org_staff(p_org) then raise exception 'forbidden'; end if;
  if p_url is null or p_url = '' then
    delete from timecard_config where org_id = p_org;
    return;
  end if;
  if p_url !~ '^https://script\.google\.com/' then
    raise exception 'The address must be an Apps Script web app (https://script.google.com/…)';
  end if;
  insert into timecard_config (org_id, url, token, enabled, updated_at, updated_by)
  values (p_org, p_url,
          coalesce(nullif(p_token, ''), (select token from timecard_config where org_id = p_org)),
          coalesce(p_enabled, true), now(), auth.uid())
  on conflict (org_id) do update
    set url = excluded.url, token = excluded.token, enabled = excluded.enabled,
        updated_at = excluded.updated_at, updated_by = excluded.updated_by;
end $$;
grant execute on function set_timecard_config(uuid, text, text, boolean) to authenticated;

-- what staff may see: the address and whether it is on — never the token
create or replace function get_timecard_config(p_org uuid)
returns table(url text, has_token boolean, enabled boolean, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.url, c.token <> '', c.enabled, c.updated_at
  from timecard_config c where c.org_id = p_org and is_org_staff(p_org);
$$;
grant execute on function get_timecard_config(uuid) to authenticated;

create table if not exists timecard_links (
  operator_id uuid primary key references operators(id) on delete cascade,
  org_id      uuid not null references orgs(id) on delete cascade,
  file_id     text not null,           -- the Google Sheet's id
  file_name   text,
  created_at  timestamptz not null default now()
);
create index if not exists tcl_org on timecard_links(org_id);
alter table timecard_links enable row level security;
drop policy if exists tcl_staff on timecard_links;
create policy tcl_staff on timecard_links for all
  using (is_org_staff(org_id)) with check (is_org_staff(org_id));
drop policy if exists tcl_own_read on timecard_links;
create policy tcl_own_read on timecard_links for select
  using (operator_id in (select current_operator_ids()));

create table if not exists timecard_days (
  operator_id uuid not null references operators(id) on delete cascade,
  work_date   date not null,
  org_id      uuid not null references orgs(id) on delete cascade,
  status      text not null check (status in ('synced', 'error')),
  message     text,
  hours       numeric(6,2),
  synced_at   timestamptz not null default now(),
  primary key (operator_id, work_date)
);
create index if not exists tcd_org on timecard_days(org_id, work_date desc);
alter table timecard_days enable row level security;
-- written by the edge function (service role) only
drop policy if exists tcd_staff_read on timecard_days;
create policy tcd_staff_read on timecard_days for select using (is_org_staff(org_id));
drop policy if exists tcd_own_read on timecard_days;
create policy tcd_own_read on timecard_days for select
  using (operator_id in (select current_operator_ids()));
