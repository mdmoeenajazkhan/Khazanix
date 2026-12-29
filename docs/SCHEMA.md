# Database Schema — Khazanix

This document is the source of truth for parity between:
- **Local SQLite:** [`src/db/schema.ts`](../src/db/schema.ts) (`expo-sqlite`, version `1`)
- **Cloud PostgreSQL + RLS Draft:** [`supabase/migrations/001_init.sql`](../supabase/migrations/001_init.sql)

## Shared Sync Metadata Columns (Required on Every Table)
| Column | SQLite Type | Postgres Type | Constraints / Default |
|---|---|---|---|
| `id` | `TEXT` | `uuid` | PRIMARY KEY, client-generated UUID v4 |
| `household_id` | `TEXT` | `uuid` | NOT NULL (`'local-household'` in Phase 1) |
| `created_by` | `TEXT` | `text` | NOT NULL, `CHECK IN ('me', 'spouse')` |
| `updated_at` | `TEXT` | `timestamptz` | NOT NULL, ISO 8601 UTC timestamp |
| `is_deleted` | `INTEGER` | `smallint` | NOT NULL DEFAULT `0`, `CHECK IN (0, 1)` |
| `visibility` | `TEXT` | `text` | NOT NULL DEFAULT `'shared'`, `CHECK IN ('shared', 'private')` |

---

## Tables

### 1. `households`
Stores top-level household metadata and display currency.
- `name` (`TEXT`, NOT NULL)
- `currency_code` (`TEXT`, NOT NULL, default `'INR'`)
- `currency_symbol` (`TEXT`, NOT NULL, default `'₹'`)
- Postgres-only: `owner_user_id` (`uuid`, references `auth.users(id)`)

### 2. `household_members`
Maps `'me'` and `'spouse'` keys to editable display names (and Supabase Auth users in Phase 2).
- `member_key` (`TEXT`, NOT NULL, `CHECK IN ('me', 'spouse')`, unique per `household_id`)
- `display_name` (`TEXT`, NOT NULL)
- `role` (`TEXT`, NOT NULL, `CHECK IN ('owner', 'partner')`)
- Postgres-only: `auth_user_id` (`uuid`, references `auth.users(id)`)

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
- `is_sample` (`INTEGER` / `smallint`, NOT NULL, default `0`)
- Postgres-only: `storage_path` (`TEXT`, nullable — Supabase Storage path for Phase 2/3)

## Indexes
- `(household_id, updated_at)` on all syncable domain tables for delta queries.
- `(household_id, occurred_at DESC)` and `(trip_tag)` on `transactions`.
- `(household_id, next_due_date ASC)` on `recurring_renewals`.
- `(linked_entity_type, linked_entity_id)` on `attachments`.

## Note on Local Device Preferences
Device-only flags (`last_used_account_id`, `active_member_key`, `biometric_lock_enabled`, `has_initialized_seed`) are stored in `expo-sqlite/kv-store` (not a synced domain table).
