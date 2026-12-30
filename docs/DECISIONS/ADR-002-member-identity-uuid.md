# ADR-002: Member Identity Is the Member UUID; `me`/`spouse` Retired

- **Status:** Accepted
- **Date:** 2026-12-30
- **Plan:** [INVITES_PLAN.md](../INVITES_PLAN.md) phase M1; decisions D-2, D-4, D-7

## Context

Through v0.2.0 the household was hard-coded to exactly two people:
`MemberKey = 'me' | 'spouse'`, `created_by CHECK IN ('me', 'spouse')` on all
7 tables, a fixed Combined/Mine/Spouse scope, and two name fields in
Settings/onboarding. The owner's story — "As a Primary user I should be able
to add or invite members via invite" — needs N members now and, later,
accounts + invites. A real invite is inseparable from auth + sync (M2/M3),
but generalising the member model locally is required under every option
and is the irreversible schema step, so it ships first (M1).

## Decision

1. **Identity:** a member is their `household_members.id` UUID. Every
   record's `created_by` holds that UUID. `MemberKey` is deleted;
   `FilterScope = 'combined' | MemberId`.
2. **Migration (schema v2):** all 7 SQLite tables are rebuilt in one
   transaction with foreign keys off (dropping a parent table with FK on
   would cascade), rewriting `me` → owner member id and `spouse` → second
   member id (looked up from the old `member_key`, stable-seed-id
   fallback), mapping role `partner` → `member`, and adding
   `status`/`color`/`joined_at`/`auth_user_id` (NULL until M2) to
   `household_members`. Web `localStorage` snapshots, device preferences
   (`active_member_key` → `active_member_id`), and v1 JSON backups migrate
   through the same pure helpers (`src/utils/members.ts`); backup
   `schema_version` becomes 2 and v1 imports remain accepted.
3. **Roles (D-2):** `owner` / `admin` / `member` / `viewer`, exactly one
   active owner, only owner/admin manage members, viewers read-only.
   Enforcement is UI gating plus a repository author guard in both
   repositories. Local roles are **not security** — anyone who can unlock
   the app can switch the active member; real enforcement is RLS in M2/M3.
4. **No fixed spouse (D-4):** the migrated second member is a normal
   member (renameable, re-roleable, removable). Fresh households start
   with the owner only; onboarding optionally adds a second member.
5. **Privacy (D-7):** private entries are visible only in their creator's
   scope; Combined hides every member's private entries. Unchanged rule,
   now N-way, applied at every surface via `filterByScope`.
6. **Removal:** soft-delete (`is_deleted = 1`, `status = 'removed'`);
   entries stay attributed to the removed member, their scope disappears,
   and the owner / last member cannot be removed.

## Consequences

- **Pros:** joint-family households work on one device today; attribution,
  scopes, and roles map directly onto the future server model
  (`auth_user_id` link, RLS by member UUID), so M2/M3 need no second
  identity migration; v0.2.0 installs and v1 backups upgrade in place.
- **Cons / Tradeoffs:** the v2 table rebuild is the riskiest migration so
  far (fixture-tested, including FK check, but not yet device-verified);
  members still share one device with no accounts, so "invite" is not
  satisfied until M3. (Update, #34: the Supabase draft now mirrors the
  member-UUID model — `created_by uuid`, roles owner/admin/member/viewer,
  RLS by `current_member_id` — plus `member_label`/`is_placeholder`;
  still a draft, not applied, until M2.)

## Update (#34, shipped in Unreleased)
Member profiles are relationship-free: name + role are required, an
optional free-text `member_label` (e.g. Amma, Flatmate, Accounts) is
display-only and never read by scope, permission or aggregate logic
(test + grep proof in `tests/memberProfiles.test.ts`), and
`is_placeholder` marks a person in the ledger with no login/device yet
(entries/budgets/goals attributable; claim-on-invite is #37). Schema and
backup v7; v1–v6 backups import with an empty label. Onboarding asks
names only and assumes no second member.
