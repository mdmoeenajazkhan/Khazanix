-- Khazanix #40: member lifecycle (draft, Phase 2/3). Parity with local
-- SQLite schema v10 (src/db/schema.ts) and docs/SCHEMA.md. Apply only as
-- part of the M2 Supabase setup; nothing here is live yet.
--
-- Lifecycle: active -> inactive (history kept, excluded from pickers,
-- reactivatable) -> left (self) / removed (owner/admin). Shared history
-- stays attributed; private rows stay creator-only and hidden from
-- everyone else; a copy already on a removed member's device cannot be
-- wiped remotely (honest copy in app/docs). Owner must transfer
-- ownership (old owner becomes admin, exactly one owner) before
-- leaving, being removed, or being marked inactive. RLS helpers already
-- require status = 'active', so inactive/left/removed memberships lose
-- access immediately when sync lands (#23/#37).

alter table public.household_members
  drop constraint if exists household_members_status_check;
alter table public.household_members
  add constraint household_members_status_check
  check (status in ('active', 'inactive', 'left', 'removed'));
alter table public.household_members
  add column if not exists status_changed_at timestamptz;

comment on column public.household_members.status is
  '#40 lifecycle: active/inactive/left/removed. Only active members may read/write (RLS helpers check status); history stays attributed.';
comment on column public.household_members.status_changed_at is
  '#40 when the lifecycle status last changed; null on pre-v10 rows.';

alter table public.audit_log
  drop constraint if exists audit_log_action_check;
alter table public.audit_log
  add constraint audit_log_action_check
  check (action in (
    'member_added', 'member_role_changed', 'member_removed',
    'member_deactivated', 'member_reactivated', 'member_left',
    'ownership_transferred', 'member_approver_changed',
    'workspace_created', 'workspace_archived', 'workspace_restored',
    'backup_exported', 'backup_imported'
  ));
