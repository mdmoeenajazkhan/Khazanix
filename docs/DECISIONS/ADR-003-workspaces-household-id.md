# ADR-003: Workspaces Reuse `households`/`household_id`; Membership Is Per-Workspace

- **Status:** Accepted
- **Date:** 2026-12-30
- **Plan:** Epic #33, story #35 (multiple workspaces with switching);
  analysis in [COMPETITIVE_MEMBERS.md](../COMPETITIVE_MEMBERS.md)

## Context

Khazanix had exactly one household. The owner needs Home, Parents, Flat
and a small company as separate ledgers in one app, with the same person
holding a different role in each, and no money ever mixing between them.
Every domain table already carries `household_id` plus sync metadata
(UUID `id`, `created_by` member UUID, `updated_at`, `is_deleted`,
`visibility`), and `household_members` already models N members with
roles and placeholder profiles (#34). The migration from the existing
single household must be lossless — it is the riskiest step.

## Decision

1. **Minimal model:** the `households` table *is* the workspace table and
   `household_id` on every row *is* the workspace id. Schema v8 is
   additive only: `households.workspace_type`
   (`household`/`group`/`company`), `icon`, `status`
   (`active`/`archived`), `archived_at`, and
   `household_members.person_id`. No data row is rewritten; the existing
   household becomes the first workspace (type `household`, active).
   Table/column names stay for sync/backup compatibility; new code says
   "workspace" (`Workspace = Household` type alias).
2. **Person vs membership:** a `household_members` row is a *membership*
   in one workspace (own role, label, placeholder flag per workspace).
   `person_id` links the same person across workspaces; existing members
   start as their own person (`person_id = id`). Creating a workspace
   adds an owner membership for the creator with the same `person_id`.
   Placeholder people get their own `person_id`, so claim-on-invite
   (#37) can later link `auth_user_id` without merging rows. Exactly one
   active owner *per workspace*.
3. **Isolation:** `AppDataContext` exposes only an active-workspace
   scoped snapshot (`scopeSnapshotToWorkspace`); every list, total,
   search, budget, goal, net-worth, renewal, vault, CSV export and
   reminder plan is computed from it. Both repositories refuse writes
   whose author, row or referenced rows (account/category/member/goal/…)
   belong to another workspace, and refuse all writes to an archived
   workspace. Private-entry hiding (D-7) is unchanged inside each
   workspace; there is no cross-workspace Combined view.
4. **Switching:** the active workspace and the remembered active member
   per workspace are device preferences; switching resets Combined/member
   scope to Combined and clears the last-used account. The switcher is
   invisible when only one workspace exists, so the single-household
   flow and wording are unchanged until a second workspace is created
   (Settings → Workspaces). Create/rename/archive/restore are gated to
   owner/admin of the relevant workspace; archive is read-only +
   restorable, never hard-delete, and the last active workspace cannot
   be archived. Archiving the open workspace switches to an active one.
5. **Templates:** workspace type picks starter categories only (copy,
   same engine): household = base catalog, group = flat/club categories,
   company = small-business expense categories. Category/sample ids are
   deterministically derived per workspace so templates and sample data
   exist once per workspace without primary-key collisions; the default
   workspace keeps legacy stable ids. Sample data loads/clears per
   active workspace only.
6. **Backup (v8):** export defaults to **all workspaces** (full-device
   restore) with a "this workspace only" option; CSV is always the
   active workspace. An all-workspaces backup restores workspaces as
   exported. A single-workspace backup — including every v1–v7 backup —
   imports into the workspace chosen at import time (the open one): if
   it came from elsewhere, rows are retargeted with deterministically
   re-derived ids (stable seed/member ids can never collide or
   overwrite another workspace), references follow, the chosen workspace
   keeps its name/type/currency, and an imported owner is demoted to
   admin when the target already has an owner. Archived workspaces
   reject single-workspace imports until restored.
7. **Notifications** follow the active workspace only and stop for
   archived workspaces, so a renewal name from another ledger never
   appears on the lock screen.

## Consequences

- **Pros:** lossless additive migration (fixture-tested in
  `tests/workspaces.test.ts`, incl. a node:sqlite v7→v8 upgrade);
  isolation is one scoping function plus repository guards, not a
  per-screen filter; roles-per-workspace and placeholder members fall
  out of the membership model; sync/RLS later keys off the same
  `household_id` (workspace id) with membership checks.
- **Cons / tradeoffs:** `household_id` naming is now historical (kept
  deliberately); reminders only cover the open workspace until sync
  (#23/#37) can schedule per membership; creating a workspace requires
  owner/admin in the current one (a viewer-only user cannot start a new
  ledger from a workspace they only view); device/Expo Go verification
  of the switcher, archive flow and v7→v8 upgrade on a real install is
  still owed (#25).
