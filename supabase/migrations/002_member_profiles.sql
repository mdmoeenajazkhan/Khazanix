-- Khazanix #34: relationship-free member profiles (draft, Phase 2/3).
-- Parity with local SQLite schema v7 (src/db/schema.ts) and docs/SCHEMA.md.
-- Apply only as part of the M2 Supabase setup; nothing here is live yet.
-- For a fresh draft database, 001_init.sql already carries these columns;
-- this migration covers a draft database created from the older 001.

alter table public.household_members
  add column if not exists member_label text not null default '',
  add column if not exists is_placeholder smallint not null default 1
    check (is_placeholder in (0, 1));

comment on column public.household_members.member_label is
  '#34 optional free-text label chosen by the household (e.g. Amma, Flatmate, Accounts). Display only: no RLS policy or logic may read it.';
comment on column public.household_members.is_placeholder is
  '#34 1 = person in the ledger with no login/device yet (auth_user_id null until claimed on invite accept, #37). Owner is never a placeholder.';

update public.household_members
set is_placeholder = 0
where role = 'owner' or auth_user_id is not null;
