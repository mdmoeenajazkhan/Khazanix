-- Khazanix #36: capability matrix, append-only audit log, approver
-- pointer (draft, Phase 2/3). Parity with local SQLite schema v9
-- (src/db/schema.ts), docs/SCHEMA.md and src/utils/capabilities.ts.
-- Apply only as part of the M2 Supabase setup; nothing here is live yet.
-- For a fresh draft database, 001_init.sql already carries these; this
-- migration covers a draft database created from the older 001-003.
--
-- Capability matrix (src/utils/capabilities.ts is the source of truth):
--   owner  = everything, incl. ownership transfer (groundwork, #40)
--   admin  = everything except transfer (members, workspace, archive,
--            budgets/goals, backup import, audit log, approve groundwork)
--   member = add entries, edit/delete own + shared entries, household
--            budgets/goals + own personal ones, export, CSV import
--   viewer = read-only everything (no add/edit/delete/import/export)
-- Private rows are creator-only for every role, owner/admin included.
-- RLS below mirrors the audit-log slice; full per-table capability
-- policies land with M2 sync (#23) and must be tested two-user first.

alter table public.household_members
  add column if not exists submits_to_member_id uuid
    references public.household_members(id) on delete set null;

comment on column public.household_members.submits_to_member_id is
  '#36 approver pointer: member in the same workspace this member submits to. Same-workspace/no-self/no-cycle validated in app (capabilities.ts); approval workflow is #38.';

-- Append-only audit log. created_by = actor member UUID. detail never
-- carries entry titles, amounts or notes — role names / export scope only.
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id of the actor
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  action text not null check (action in (
    'member_added', 'member_role_changed', 'member_removed',
    'member_approver_changed', 'workspace_created',
    'workspace_archived', 'workspace_restored',
    'backup_exported', 'backup_imported'
  )),
  target_type text not null check (target_type in ('member', 'workspace', 'backup')),
  target_id uuid,
  detail text
);

create index if not exists idx_audit_household_updated
  on public.audit_log (household_id, updated_at);

-- Caller's role in one workspace (null = not a member there).
create or replace function public.current_member_role(target_household_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select hm.role
  from public.household_members hm
  where hm.household_id = target_household_id
    and hm.auth_user_id = auth.uid()
    and hm.is_deleted = 0
    and hm.status = 'active'
  limit 1;
$$;

alter table public.audit_log enable row level security;

-- Owner/admin of that workspace may read its log; nobody else.
create policy "audit_log_select_owner_admin"
  on public.audit_log for select
  using (public.current_member_role(household_id) in ('owner', 'admin'));

-- A member may append rows for their own actions only. There are
-- deliberately NO update/delete policies: the log is append-only.
create policy "audit_log_insert_own_action"
  on public.audit_log for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
    and is_deleted = 0
  );
