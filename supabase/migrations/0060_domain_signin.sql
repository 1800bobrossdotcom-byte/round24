-- ============================================================
-- 0060 — sign in with a company Google account, join as crew
--
-- A workspace can claim an email domain (evolution24.net). Anyone who signs
-- in with a Google account on that domain, and is in no workspace yet, joins
-- it with the domain's role (crew by default) and gets an active field seat,
-- so the timer and receipts work on their first visit. No invite needed.
--
-- What proves the address: a Google identity whose verified email is the
-- account's email. A password sign-up on the domain is not enough on its own
-- (confirmations can be switched off), so require_google defaults to true.
--
-- Someone the office removes stays out: deleting a domain member's seat
-- records them in org_domain_removed, and join_by_email_domain() skips them.
-- Adding them back any other way (an invite, the platform console) clears it.
-- ============================================================

create table if not exists org_email_domains (
  domain          text primary key check (domain ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$'),
  org_id          uuid not null references orgs(id) on delete cascade,
  role            text not null default 'tech' check (role in ('tech', 'viewer')),
  field_work      boolean not null default true,     -- give new joiners an active operator seat
  require_google  boolean not null default true,
  enabled         boolean not null default true,
  created_at      timestamptz not null default now()
);
create index if not exists org_email_domains_org on org_email_domains(org_id);
alter table org_email_domains enable row level security;
-- staff can see which domain their workspace claims; changes go through SQL
-- (a platform admin), never the browser: a domain is a standing open door
drop policy if exists oed_staff_read on org_email_domains;
create policy oed_staff_read on org_email_domains for select using (is_org_staff(org_id));

create table if not exists org_domain_removed (
  org_id      uuid not null references orgs(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  removed_at  timestamptz not null default now(),
  primary key (org_id, user_id)
);
alter table org_domain_removed enable row level security;
drop policy if exists odr_staff_read on org_domain_removed;
create policy odr_staff_read on org_domain_removed for select using (is_org_staff(org_id));

-- a seat removed from a workspace that has a domain → remember it, so the
-- person can't walk straight back in by signing in again
create or replace function _track_domain_removal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(old.is_support, false) then return old; end if;
  -- the person or the workspace is being deleted (a cascade): nothing to keep out
  if not exists (select 1 from auth.users u where u.id = old.user_id)
     or not exists (select 1 from orgs o where o.id = old.org_id) then return old; end if;
  if exists (select 1 from org_email_domains d where d.org_id = old.org_id) then
    insert into org_domain_removed (org_id, user_id) values (old.org_id, old.user_id)
    on conflict (org_id, user_id) do update set removed_at = now();
  end if;
  return old;
end $$;
drop trigger if exists memberships_domain_removed on memberships;
create trigger memberships_domain_removed after delete on memberships
  for each row execute function _track_domain_removal();

-- added back on purpose (invite, console) → the block no longer applies
create or replace function _clear_domain_removal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from org_domain_removed r where r.org_id = new.org_id and r.user_id = new.user_id;
  return new;
end $$;
drop trigger if exists memberships_domain_readded on memberships;
create trigger memberships_domain_readded after insert on memberships
  for each row execute function _clear_domain_removal();

-- called by the app right after sign-in when the person has no workspace.
-- Returns the seat it made, or nothing when the address doesn't qualify.
create or replace function join_by_email_domain()
returns table(org_id uuid, role text)
language plpgsql security definer set search_path = public, auth as $$
#variable_conflict use_column
declare
  v_uid    uuid := auth.uid();
  v_email  text;
  v_conf   timestamptz;
  v_name   text;
  v_dom    text;
  d        org_email_domains;
begin
  if v_uid is null then return; end if;

  select lower(u.email), u.email_confirmed_at,
         nullif(trim(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')), '')
    into v_email, v_conf, v_name
    from auth.users u where u.id = v_uid;
  if v_email is null or v_conf is null or position('@' in v_email) = 0 then return; end if;

  v_dom := split_part(v_email, '@', 2);
  select * into d from org_email_domains x where x.domain = v_dom and x.enabled;
  if d.org_id is null then return; end if;

  -- the address has to be a verified Google identity, not just a typed email
  if d.require_google and not exists (
    select 1 from auth.identities i
     where i.user_id = v_uid and i.provider = 'google'
       and lower(i.identity_data ->> 'email') = v_email
       and coalesce(i.identity_data ->> 'email_verified', 'false') = 'true'
  ) then return; end if;

  -- already somewhere (this workspace or another): leave seats alone
  if exists (select 1 from memberships m where m.user_id = v_uid and not coalesce(m.is_support, false)) then
    return query select m.org_id, m.role from memberships m where m.user_id = v_uid and m.org_id = d.org_id;
    return;
  end if;

  -- the office took this person out: only the office lets them back in
  if exists (select 1 from org_domain_removed r where r.org_id = d.org_id and r.user_id = v_uid) then return; end if;

  insert into memberships (org_id, user_id, role) values (d.org_id, v_uid, d.role)
  on conflict (org_id, user_id) do nothing;

  if d.field_work and d.role = 'tech' then
    if exists (select 1 from operators o where o.org_id = d.org_id and o.user_id = v_uid) then
      update operators o set status = 'active' where o.org_id = d.org_id and o.user_id = v_uid and o.status = 'inactive';
    else
      insert into operators (org_id, user_id, display_name, role, status)
      values (d.org_id, v_uid, coalesce(v_name, split_part(v_email, '@', 1)), 'tech', 'active');
    end if;
  end if;

  return query select d.org_id, d.role;
end $$;
revoke all on function join_by_email_domain() from public;
revoke all on function join_by_email_domain() from anon;   -- Supabase grants anon by default
grant execute on function join_by_email_domain() to authenticated;

-- Evolution24 claims evolution24.net (only where that workspace exists)
insert into org_email_domains (domain, org_id, role)
select 'evolution24.net', o.id, 'tech' from orgs o
 where o.id = '10233d8a-0d9b-4f7d-9df7-65ef915c36f3'
on conflict (domain) do nothing;
