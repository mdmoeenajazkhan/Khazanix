# Database Schema — Khazanix

This document is the source of truth for parity between:
- **Local SQLite:** [`src/db/schema.ts`](../src/db/schema.ts) (`expo-sqlite`, version `10` — #40 member lifecycle; v9 #36 capabilities/audit/approver; v8 #35 workspaces (ADR-003); v7 #34 member profiles; v6 #22 goals/wealth/snapshots; v5 #20 tags/splits/recurring templates; v4 #18 category budgets; v3 was #19 reminder opt-out + vault expiry, v2 M1 N-member local model, v1 the fixed `me`/`spouse` schema)
- **Cloud PostgreSQL + RLS Draft:** [`supabase/migrations/001_init.sql`](../supabase/migrations/001_init.sql) + [`002_member_profiles.sql`](../supabase/migrations/002_member_profiles.sql) + [`003_workspaces.sql`](../supabase/migrations/003_workspaces.sql) + [`004_capabilities_audit_approver.sql`](../supabase/migrations/004_capabilities_audit_approver.sql) + [`005_member_lifecycle.sql`](../supabase/migrations/005_member_lifecycle.sql) (draft only, not applied; member-UUID `created_by`, RLS by membership in the row's workspace)

## Shared Sync Metadata Columns (Required on Every Table)
| Column | SQLite Type | Postgres Type | Constraints / Default |
|---|---|---|---|
| `id` | `TEXT` | `uuid` | PRIMARY KEY, client-generated UUID v4 |
| `household_id` | `TEXT` | `uuid` | NOT NULL — **the workspace id** (#35/ADR-003; the first workspace keeps `'local-household'`) |
| `created_by` | `TEXT` | `uuid` | NOT NULL, `household_members.id` of the author (member UUID since schema v2/M1) |
| `updated_at` | `TEXT` | `timestamptz` | NOT NULL, ISO 8601 UTC timestamp |
| `is_deleted` | `INTEGER` | `smallint` | NOT NULL DEFAULT `0`, `CHECK IN (0, 1)` |
| `visibility` | `TEXT` | `text` | NOT NULL DEFAULT `'shared'`, `CHECK IN ('shared', 'private')` |

---

## Tables

### 1. `households` (workspaces, #35/ADR-003)
One row per **workspace** — Home, Parents, Flat, a small company — each a
separate ledger. The table/column names stay `households`/`household_id`
for sync/backup compatibility; `household_id` on every domain row is the
workspace id, and a workspace row's own `household_id` equals its `id`.
- `name` (`TEXT`, NOT NULL)
- `currency_code` (`TEXT`, NOT NULL, default `'INR'`)
- `currency_symbol` (`TEXT`, NOT NULL, default `'₹'`)
- `workspace_type` (`TEXT`, NOT NULL DEFAULT `'household'`, `CHECK IN ('household', 'group', 'company')`, schema v8/#35 — drives starter categories/templates/copy, same engine)
- `icon` (`TEXT`, NOT NULL DEFAULT `'home-outline'`, schema v8 — switcher icon)
- `status` (`TEXT`, NOT NULL DEFAULT `'active'`, `CHECK IN ('active', 'archived')`, schema v8 — archived = read-only, restorable, never hard-deleted with history; last active workspace cannot be archived)
- `archived_at` (`TEXT`/`timestamptz`, nullable, schema v8)
- Postgres-only: `owner_user_id` (`uuid`, references `auth.users(id)`)

Migration v8 is additive only: the existing household becomes the first
workspace (type `household`, active) and no data row is rewritten, so the
single-household → workspace upgrade is lossless (fixture-tested).
Isolation: the app reads an active-workspace-scoped snapshot only, and
both repositories reject writes whose author/row/references belong to
another workspace or to an archived workspace.

### 2. `household_members`
One row per **membership** in one workspace (M1 N-member local model,
ADR-002; #35/ADR-003). Identity is the row `id` (UUID); every record's
`created_by` references it. Exactly one active `owner` **per workspace**;
the same person can be owner in Home and viewer in Parents. Lifecycle (#40): `active` → `inactive` (owner/admin; history kept,
excluded from pickers/scope/approver/authoring, reactivatable) →
`left` (self) / `removed` (owner/admin, incl. inactive), soft-deleted
(`is_deleted = 1`) with entries staying attributed and private entries
hidden from everyone else; any of inactive/left/removed can be brought
back. Ownership transfer is owner-only to an active same-workspace
member, old owner becomes admin; the owner cannot leave, be removed or
be marked inactive before transferring. Retention: records are never
deleted by lifecycle changes, and a copy already on a person's own
device cannot be wiped remotely.
- `display_name` (`TEXT`, NOT NULL — name only; relationship is never assumed, #34)
- `member_label` (`TEXT`, NOT NULL DEFAULT `''`, schema v7/#34 — optional free-text label such as Amma/Flatmate/Accounts; **display only: no scope, permission, aggregate or RLS logic may read it**)
- `is_placeholder` (`INTEGER`/`smallint`, NOT NULL DEFAULT `1`, `CHECK IN (0, 1)`, schema v7/#34 — 1 = person in the ledger with no login/device yet, `auth_user_id` NULL until claimed on invite accept #37; owner is always 0; entries/budgets/goals may be attributed to a placeholder, viewer read-only unchanged)
- `role` (`TEXT`, NOT NULL, `CHECK IN ('owner', 'admin', 'member', 'viewer')`, decision D-2)
- `status` (`TEXT`, NOT NULL, `CHECK IN ('active', 'inactive', 'left', 'removed')`, schema v10/#40)
- `status_changed_at` (`TEXT`/`timestamptz`, nullable, schema v10/#40 — when lifecycle status last changed; NULL on pre-v10 rows)
- `color` (`TEXT`, NOT NULL, avatar palette hex)
- `joined_at` (`TEXT`, NOT NULL, ISO UTC)
- `person_id` (`TEXT`/`uuid`, schema v8/#35 — person identity across workspaces; memberships of the same person share it, placeholder people get their own; existing members migrate to `person_id = id`)
- `auth_user_id` (`TEXT`/`uuid`, nullable — future Supabase Auth link, M2; always NULL in M1)
- `submits_to_member_id` (`TEXT`/`uuid`, nullable FK → `household_members.id`, schema v9/#36 — approver pointer: the member in the **same workspace** this member submits to; owner/admin set it in the member form, validated same-workspace, not self, no cycles, cleared when the approver is removed; no approval workflow reads it yet — that is #38)

Migration v2 rebuilds all 7 tables dropping the v1 `('me', 'spouse')` CHECKs,
rewrites `created_by` `me` → owner member id / `spouse` → second member id,
and maps role `partner` → `member` (D-4: the former fixed spouse is a normal
member). Web `localStorage` snapshots and v1 JSON backups migrate the same
way (`src/utils/members.ts`); backup `schema_version` is now `10` (#40), v1–v9 imports
still accepted (older backups import with no budgets/templates/goals/wealth, no
tags/splits, an empty `member_label`, an empty audit log and no approver;
placeholder defaults to owner/auth-linked = 0, anyone else = 1). Backup export defaults to **all workspaces** with a
this-workspace-only option (`scope` in the payload); an all-workspaces backup
restores workspaces as exported, while a single-workspace/legacy backup imports
into the workspace chosen at import time with deterministically re-derived ids
(no collisions with another workspace, imported owner demoted to admin when the
target already has an owner). CSV export is always the active workspace. Migration v7 adds `member_label` + `is_placeholder` and
marks the owner (and any auth-linked member) as not a placeholder; existing
non-owner members default to placeholder because no login exists yet, and can be
marked “Uses this device” in Settings → Members.

### 3. `accounts`
Financial accounts used for transactions and renewals.
- `name` (`TEXT`, NOT NULL)
- `type` (`TEXT`, NOT NULL, `CHECK IN ('bank', 'credit_card', 'cash', 'upi')`)
- `institution` (`TEXT`, nullable)
- `opening_balance` (`REAL` / `numeric(14,2)`, NOT NULL, default `0`; credit-card amount owed is stored negative)
- `last4` (`TEXT`, nullable)
- `is_sample` (`INTEGER` / `smallint`, NOT NULL, default `0`)

Accounts are never seeded by the base catalog (UI-4/D4): real accounts come
from onboarding/Settings; the four demo accounts ship only with opt-in sample
data at `is_sample = 1` and are purged by Clear Sample Data unless a user
record references them. Pre-UI-4 installs may hold the demo accounts
unflagged; they are reflagged only on exact seed identity (id, name, type,
institution, opening balance, last4) with no non-sample references.

### 4. `categories`
Two-level nested category tree (e.g., `Travel` → `Flights`, `Insurance` → `Term Life`).
Base catalog roots: Income, Insurance, Auto & Vehicle, Travel, Home & Living
(Groceries lives here), Healthcare, Food & Dining, Shopping, EMI & Loans,
Investments (SIP / Mutual Funds, PPF / EPF, Stocks), Subscriptions,
Education, Domestic Help, Gifts & Occasions, Personal Care, Kids & Family.
Base categories carry stable UUIDs and `is_sample = 0`; additions merge
idempotently into existing installs on launch without overwriting user rows.
- `name` (`TEXT`, NOT NULL)
- `parent_id` (`TEXT` / `uuid`, nullable FK → `categories.id`)
- `kind` (`TEXT`, NOT NULL, `CHECK IN ('income', 'expense')`)
- `icon` (`TEXT`, NOT NULL, Ionicons name)
- `color` (`TEXT`, NOT NULL, hex string)
- `is_sample` (`INTEGER` / `smallint`, NOT NULL, default `0`)

### 5. `transactions`
Income and expense ledger entries.
- `account_id` (`TEXT` / `uuid`, NOT NULL FK → `accounts.id`)
- `category_id` (`TEXT` / `uuid`, NOT NULL FK → `categories.id`)
- `type` (`TEXT`, NOT NULL, `CHECK IN ('income', 'expense')`)
- `amount` (`REAL` / `numeric(14,2)`, NOT NULL, `> 0`)
- `occurred_at` (`TEXT` / `date`, NOT NULL, `YYYY-MM-DD`)
- `title` (`TEXT`, NOT NULL)
- `notes` (`TEXT`, nullable)
- `trip_tag` (`TEXT`, nullable — e.g., `'Goa Trip 2026'`)
- `renewal_id` (`TEXT` / `uuid`, nullable FK → `recurring_renewals.id`)
- `tags` (`TEXT` JSON array / `jsonb`, #20 schema v5 — normalised lowercase tags without `#`; a JSON column, not a join table, because tags are entry labels with no identity of their own and must travel inside the entry's backup row)
- `split_lines` (`TEXT` JSON array / `jsonb`, #20 — `[{category_id, amount, note?}]` summing exactly to `amount`; parent `category_id` = first line; balances/metrics count the parent total once, category/budget aggregation uses the lines; CSV export writes one row per line with parent `amount` on the first line only and `split_amount` per line, and re-import regroups by entry id)
- `is_sample` (`INTEGER` / `smallint`, NOT NULL, default `0`)

### 6. `recurring_renewals`
Irregular/recurring commitments driving the sinking-fund monthly reserve calculation.
- `title` (`TEXT`, NOT NULL)
- `category_id` (`TEXT` / `uuid`, NOT NULL FK → `categories.id`)
- `account_id` (`TEXT` / `uuid`, nullable FK → `accounts.id`)
- `amount` (`REAL` / `numeric(14,2)`, NOT NULL, `> 0`)
- `frequency` (`TEXT`, NOT NULL, `CHECK IN ('monthly', 'quarterly', 'half_yearly', 'annual')`)
- `next_due_date` (`TEXT` / `date`, NOT NULL, `YYYY-MM-DD`)
- `auto_debit` (`INTEGER` / `smallint`, NOT NULL, default `0`)
- `provider` (`TEXT`, nullable)
- `policy_number` (`TEXT`, nullable)
- `notes` (`TEXT`, nullable)
- `last_paid_at` (`TEXT` / `date`, nullable)
- `reminders_enabled` (`INTEGER` / `smallint`, NOT NULL, default `1` — per-renewal reminder opt-out, #19; schema v3)
- `is_sample` (`INTEGER` / `smallint`, NOT NULL, default `0`)

### 7. `attachments`
Receipts, invoices, insurance policies, and metadata notes linked to transactions or renewals.
- `title` (`TEXT`, NOT NULL)
- `attachment_type` (`TEXT`, NOT NULL, `CHECK IN ('receipt', 'policy', 'invoice', 'note')`)
- `linked_entity_type` (`TEXT`, nullable, `CHECK IN ('transaction', 'renewal')`)
- `linked_entity_id` (`TEXT` / `uuid`, nullable)
- `file_name` (`TEXT`, nullable)
- `mime_type` (`TEXT`, nullable)
- `local_file_uri` (`TEXT`, nullable — device-local persistent path under `Paths.document/vault`)
- `provider` (`TEXT`, nullable)
- `policy_number` (`TEXT`, nullable)
- `notes` (`TEXT`, nullable)
- `expiry_date` (`TEXT` / `date`, nullable, `YYYY-MM-DD` — document expiry, #19; schema v3)
- `is_sample` (`INTEGER` / `smallint`, NOT NULL, default `0`)
- Postgres-only: `storage_path` (`TEXT`, nullable — Supabase Storage path for Phase 2/3)

### 8. `category_budgets`
Monthly spending budgets (#18, schema v4). A household budget
(`member_id` NULL) is evaluated in Combined scope against shared spend
only; a personal budget (`member_id` set) only in that member's scope
against their own spend including private entries — the two never mix.
Parent-category budgets include child-category spend; totals count only
the outermost budgeted category. Rollover carries last month's unspent
amount into this month only.
- `category_id` (`TEXT` / `uuid`, NOT NULL FK → `categories.id`, expense categories only)
- `member_id` (`TEXT` / `uuid`, nullable FK → `household_members.id`; NULL = household budget)
- `monthly_amount` (`REAL` / `numeric(14,2)`, NOT NULL, `> 0`)
- `rollover` (`INTEGER` / `smallint`, NOT NULL, default `0`)
- `is_sample` (`INTEGER` / `smallint`, NOT NULL, default `0`)
- One active budget per (category, member-or-household), enforced in both repositories.

### 9. `recurring_templates`
Recurring entry templates (#20, schema v5): rent/SIP/salary drafts the
user confirms — never posted silently. Confirm creates the transaction
and advances `next_due_date` past today (weekly +7d, monthly with
month-end clamp); skip advances without creating.
- `account_id`, `category_id` (FKs), `type`, `amount`, `title`, `notes`
- `tags` (JSON array, as transactions)
- `frequency` (`CHECK IN ('weekly', 'monthly')`), `next_due_date`, `last_confirmed_at`
- `is_sample` — sample SIP template ships with opt-in sample data

### 10. `savings_goals` + `goal_contributions`
Savings goals (#22, schema v6). Household goal (`member_id` NULL) counts
shared contributions in Combined scope; personal goal only in that
member's scope (private). Scope never changes after creation, because
contributions carry the goal's visibility.
- Goal: `name`, `icon`, `target_amount` (> 0), `target_date` (nullable),
  `member_id` (nullable), `status` (`active`/`completed`/`archived`),
  `started_at` (pace), `completed_at`, `notes`, `is_sample`
- Contribution: `goal_id` FK, `amount` (!= 0), `occurred_at`, `note`,
  `transaction_id` (nullable reference only — a linked entry is never
  auto-counted, so spend cannot double as a contribution), `is_sample`
- Monthly-needed = remaining / calendar months from this month to the
  target month inclusive; past date = whole remainder due now.

### 11. `wealth_items` + `net_worth_snapshots`
Manual net worth (#22, schema v6). Account balances are computed from
the ledger in scope; everything else is a user-typed manual value with
an as-of date — no live prices, no broker/bank login.
- Wealth item: `name`, `kind` (`asset`/`liability`), `category`
  (fd/ppf_epf/mutual_funds/stocks/gold/property/other_asset or
  home_loan/car_loan/personal_loan/card_due/other_liability),
  `member_id` (nullable, same scope model), `value` (>= 0),
  `as_of_date`, `notes`, `is_sample`
- Snapshot: `member_id` (nullable), `snapshot_date`, `assets_total`,
  `liabilities_total`, `net_worth`, `breakdown` (JSON
  account/card/manual split), `is_sample`. History/delta is per scope.

### 12. `audit_log` (#36, schema v9; lifecycle actions v10/#40)
Append-only activity log per workspace: member added / role changed /
removed / deactivated / reactivated / left / ownership transferred /
approver changed, workspace created / archived / restored,
backup exported / imported. Full sync metadata (`created_by` = the
actor). Owner/admin of that workspace can read it in Settings → Activity
log; there is **no update or delete path** in the UI or repository API,
backup import merges it by union (history can be added, never rewritten
or removed, tombstones ignored), and the Supabase draft has no
update/delete RLS policies. Privacy: a row records actor, event kind,
target member/workspace id and a short `detail` (role names, export
scope) — never entry titles, amounts, notes or account details.
- `action` (`CHECK IN ('member_added', 'member_role_changed', 'member_removed', 'member_deactivated', 'member_reactivated', 'member_left', 'ownership_transferred', 'member_approver_changed', 'workspace_created', 'workspace_archived', 'workspace_restored', 'backup_exported', 'backup_imported')`)
- `target_type` (`CHECK IN ('member', 'workspace', 'backup')`), `target_id` (nullable), `detail` (nullable, short)

## Capability matrix (#36)
Single source of truth: `src/utils/capabilities.ts`, enforced in **both
repositories** on every write path (including CSV/backup import and
recurring confirm) and mirrored in the UI (hide/disable + plain reason).
Local roles gate this device only — anyone who can unlock the app can
switch the active member; accounts + RLS (#23/#37) will mirror this
matrix server-side. Archived workspaces are read-only for everyone
(restore + reading the log excepted).

| Action | Owner | Admin | Member | Viewer |
|---|---|---|---|---|
| Add entry (incl. capture, recurring confirm) | ✓ | ✓ | ✓ | — |
| Edit/delete own entry | ✓ | ✓ | ✓ | — |
| Edit/delete someone else's **shared** entry | ✓ | ✓ | ✓ | — |
| Edit/delete someone else's **private** entry | — | — | — | — |
| Export backup / CSV | ✓ | ✓ | ✓ | — |
| Import entries (CSV) | ✓ | ✓ | ✓ | — |
| Import backup | ✓ | ✓ | — | — |
| Manage members (add/role/remove/approver) | ✓ | ✓ | — | — |
| Manage workspace (create/rename/currency) | ✓ | ✓ | — | — |
| Archive/restore workspace | ✓ | ✓ | — | — |
| Budgets/goals (household + own personal) | ✓ | ✓ | ✓ | — |
| Personal budget/goal for a placeholder | ✓ | ✓ | — | — |
| Personal budget/goal for another app user | — | — | — | — |
| Load/clear sample data | ✓ | ✓ | — | — |
| View activity log | ✓ | ✓ | — | — |
| Approve entries (groundwork; workflow #38) | ✓ | ✓ | — | — |
| Transfer ownership (groundwork; lifecycle #40) | ✓ | — | — | — |

Pre-#36 behaviour audit: shared-entry editing by any non-viewer and
member-managed household budgets/goals are preserved (household flow).
Narrowed deliberately: private rows are now creator-only in the
repository too (edit/delete previously took no actor), personal budgets
follow the personal-goals rule, and export/backup-import/sample-data —
previously ungated, so a viewer could import a backup over the
household — now need a writing role / owner-admin respectively.

## Indexes
- `(household_id, updated_at)` on all syncable domain tables for delta queries.
- `(household_id, occurred_at DESC)` and `(trip_tag)` on `transactions`.
- `(household_id, next_due_date ASC)` on `recurring_renewals`.
- `(linked_entity_type, linked_entity_id)` on `attachments`.
- `(household_id, status)` on `household_members`; `(person_id)` on `household_members` and `(status, is_deleted)` on `households` (v8).
- `(category_id, member_id)` on `category_budgets`.
- `(household_id, next_due_date)` on `recurring_templates`.
- `(household_id, updated_at)` on `savings_goals`/`wealth_items`.
- `(goal_id, occurred_at DESC)` on `goal_contributions`.
- `(member_id, snapshot_date)` on `net_worth_snapshots`.
- `(household_id, updated_at)` on `audit_log` (v9).

## Note on Local Device Preferences
Device-only flags (`last_used_account_id`, `active_member_id`, `active_workspace_id`, `active_member_by_workspace`, `biometric_lock_enabled`, `has_initialized_seed`, `has_completed_onboarding`, `theme_preference`, `category_rules` keyed by workspace, `reminders_enabled`, `last_backup_at`) are stored in `expo-sqlite/kv-store` (not a synced domain table). `active_member_id` is who is holding this device in the active workspace, not an identity; legacy `active_member_key` (`me`/`spouse`) migrates on read, and pre-#35 prefs default to the first workspace.
