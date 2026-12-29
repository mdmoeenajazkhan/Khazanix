export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Versioned SQLite migrations for Khazanix local-first storage.
 * Every domain table MUST include:
 *   id (TEXT PRIMARY KEY - client UUID),
 *   household_id (TEXT NOT NULL),
 *   created_by (TEXT CHECK IN ('me', 'spouse')),
 *   updated_at (TEXT NOT NULL - ISO UTC),
 *   is_deleted (INTEGER NOT NULL DEFAULT 0),
 *   visibility (TEXT NOT NULL DEFAULT 'shared' CHECK IN ('shared', 'private'))
 *
 * Mirror every schema change in docs/SCHEMA.md and supabase/migrations/.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: '001_init_local_first_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS households (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'me' CHECK (created_by IN ('me', 'spouse')),
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        name TEXT NOT NULL,
        currency_code TEXT NOT NULL DEFAULT 'INR',
        currency_symbol TEXT NOT NULL DEFAULT '₹'
      );

      CREATE TABLE IF NOT EXISTS household_members (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'me' CHECK (created_by IN ('me', 'spouse')),
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        member_key TEXT NOT NULL CHECK (member_key IN ('me', 'spouse')),
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'partner' CHECK (role IN ('owner', 'partner')),
        UNIQUE (household_id, member_key),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'me' CHECK (created_by IN ('me', 'spouse')),
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('bank', 'credit_card', 'cash', 'upi')),
        institution TEXT,
        opening_balance REAL NOT NULL DEFAULT 0,
        last4 TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'me' CHECK (created_by IN ('me', 'spouse')),
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        name TEXT NOT NULL,
        parent_id TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
        icon TEXT NOT NULL DEFAULT 'pricetag-outline',
        color TEXT NOT NULL DEFAULT '#C98A1B',
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
        FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS recurring_renewals (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'me' CHECK (created_by IN ('me', 'spouse')),
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        title TEXT NOT NULL,
        category_id TEXT NOT NULL,
        account_id TEXT,
        amount REAL NOT NULL CHECK (amount > 0),
        frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'quarterly', 'half_yearly', 'annual')),
        next_due_date TEXT NOT NULL,
        auto_debit INTEGER NOT NULL DEFAULT 0 CHECK (auto_debit IN (0, 1)),
        provider TEXT,
        policy_number TEXT,
        notes TEXT,
        last_paid_at TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
        FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'me' CHECK (created_by IN ('me', 'spouse')),
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        account_id TEXT NOT NULL,
        category_id TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        amount REAL NOT NULL CHECK (amount > 0),
        occurred_at TEXT NOT NULL,
        title TEXT NOT NULL,
        notes TEXT,
        trip_tag TEXT,
        renewal_id TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE RESTRICT,
        FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
        FOREIGN KEY (renewal_id) REFERENCES recurring_renewals(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'me' CHECK (created_by IN ('me', 'spouse')),
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        title TEXT NOT NULL,
        attachment_type TEXT NOT NULL CHECK (attachment_type IN ('receipt', 'policy', 'invoice', 'note')),
        linked_entity_type TEXT CHECK (linked_entity_type IN ('transaction', 'renewal')),
        linked_entity_id TEXT,
        file_name TEXT,
        mime_type TEXT,
        local_file_uri TEXT,
        provider TEXT,
        policy_number TEXT,
        notes TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_accounts_household_updated ON accounts (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_categories_household_updated ON categories (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_transactions_household_date ON transactions (household_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_transactions_household_updated ON transactions (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_transactions_trip ON transactions (trip_tag);
      CREATE INDEX IF NOT EXISTS idx_renewals_household_due ON recurring_renewals (household_id, next_due_date ASC);
      CREATE INDEX IF NOT EXISTS idx_renewals_household_updated ON recurring_renewals (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_attachments_linked ON attachments (linked_entity_type, linked_entity_id);
      CREATE INDEX IF NOT EXISTS idx_attachments_household_updated ON attachments (household_id, updated_at);
    `,
  },
];

export const CURRENT_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;
