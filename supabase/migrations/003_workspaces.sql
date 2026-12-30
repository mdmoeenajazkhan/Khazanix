-- Khazanix #35: multiple workspaces (draft, Phase 2/3).
-- Parity with local SQLite schema v8 (src/db/schema.ts), docs/SCHEMA.md
-- and ADR-003. Apply only as part of the M2 Supabase setup; nothing here
-- is live yet. For a fresh draft database, 001_init.sql already carries
-- these columns; this migration covers a draft database created from
-- the older 001/002.
--
-- Model: households IS the workspace table; household_id on every domain
-- row IS the workspace id. A household_members row is a membership in
-- one workspace; person_id links the same person across workspaces
-- (own role in each). RLS must therefore check membership in the row's
-- household_id workspace, never merely that the caller is a member
-- somewhere, and archived workspaces are read-only for members.

alter table public.households
  add column if not exists workspace_type text not null default 'household'
    check (workspace_type in ('household', 'group', 'company')),
  add column if not exists icon text not null default 'home-outline',
  add column if not exists status text not null default 'active'
    check (status in ('active', 'archived')),
  add column if not exists archived_at timestamptz;

alter table public.household_members
  add column if not exists person_id uuid;

update public.household_members
set person_id = id
where person_id is null;

create index if not exists idx_members_person
  on public.household_members (person_id);
create index if not exists idx_households_status
  on public.households (status, is_deleted);

comment on column public.households.workspace_type is
  '#35 household/group/company: drives defaults/templates/copy, same engine (ADR-003).';
comment on column public.households.status is
  '#35 active/archived. Archived = read-only, restorable, never hard-deleted with history.';
comment on column public.household_members.person_id is
  '#35 person identity across workspaces. A member row is a membership in one workspace with its own role; the same person in Home/Parents/Company shares one person_id.';
