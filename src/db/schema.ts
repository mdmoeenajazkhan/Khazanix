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
 *   created_by (TEXT — household_members.id UUID since v2/M1),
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
  {
    version: 2,
    name: '002_n_member_local_model',
    // M1 (docs/INVITES_PLAN.md): member identity becomes the member UUID.
    // Rebuilds every table dropping the ('me','spouse') CHECKs, rewrites
    // created_by 'me'->owner member id / 'spouse'->second member id
    // (looked up from household_members.member_key, stable-id fallback),
    // partner->member role (D-4), and adds status/color/joined_at/
    // auth_user_id to household_members. Runs with foreign_keys OFF
    // (see runMigrations) inside one transaction; data-preserving.
    sql: `
      CREATE TABLE households_v2 (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        name TEXT NOT NULL,
        currency_code TEXT NOT NULL DEFAULT 'INR',
        currency_symbol TEXT NOT NULL DEFAULT '₹'
      );
      INSERT INTO households_v2 SELECT
        id, household_id,
        CASE created_by
          WHEN 'me' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'me'), '00000000-0000-4000-8000-000000000001')
          WHEN 'spouse' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'spouse'), '00000000-0000-4000-8000-000000000002')
          ELSE created_by END,
        updated_at, is_deleted, visibility, name, currency_code, currency_symbol
      FROM households;
      DROP TABLE households;
      ALTER TABLE households_v2 RENAME TO households;

      CREATE TABLE accounts_v2 (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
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
      INSERT INTO accounts_v2 SELECT
        id, household_id,
        CASE created_by
          WHEN 'me' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'me'), '00000000-0000-4000-8000-000000000001')
          WHEN 'spouse' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'spouse'), '00000000-0000-4000-8000-000000000002')
          ELSE created_by END,
        updated_at, is_deleted, visibility, name, type, institution,
        opening_balance, last4, is_sample
      FROM accounts;
      DROP TABLE accounts;
      ALTER TABLE accounts_v2 RENAME TO accounts;

      CREATE TABLE categories_v2 (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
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
      INSERT INTO categories_v2 SELECT
        id, household_id,
        CASE created_by
          WHEN 'me' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'me'), '00000000-0000-4000-8000-000000000001')
          WHEN 'spouse' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'spouse'), '00000000-0000-4000-8000-000000000002')
          ELSE created_by END,
        updated_at, is_deleted, visibility, name, parent_id, kind, icon,
        color, is_sample
      FROM categories;
      DROP TABLE categories;
      ALTER TABLE categories_v2 RENAME TO categories;

      CREATE TABLE recurring_renewals_v2 (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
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
      INSERT INTO recurring_renewals_v2 SELECT
        id, household_id,
        CASE created_by
          WHEN 'me' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'me'), '00000000-0000-4000-8000-000000000001')
          WHEN 'spouse' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'spouse'), '00000000-0000-4000-8000-000000000002')
          ELSE created_by END,
        updated_at, is_deleted, visibility, title, category_id, account_id,
        amount, frequency, next_due_date, auto_debit, provider,
        policy_number, notes, last_paid_at, is_sample
      FROM recurring_renewals;
      DROP TABLE recurring_renewals;
      ALTER TABLE recurring_renewals_v2 RENAME TO recurring_renewals;

      CREATE TABLE transactions_v2 (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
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
      INSERT INTO transactions_v2 SELECT
        id, household_id,
        CASE created_by
          WHEN 'me' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'me'), '00000000-0000-4000-8000-000000000001')
          WHEN 'spouse' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'spouse'), '00000000-0000-4000-8000-000000000002')
          ELSE created_by END,
        updated_at, is_deleted, visibility, account_id, category_id, type,
        amount, occurred_at, title, notes, trip_tag, renewal_id, is_sample
      FROM transactions;
      DROP TABLE transactions;
      ALTER TABLE transactions_v2 RENAME TO transactions;

      CREATE TABLE attachments_v2 (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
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
      INSERT INTO attachments_v2 SELECT
        id, household_id,
        CASE created_by
          WHEN 'me' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'me'), '00000000-0000-4000-8000-000000000001')
          WHEN 'spouse' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'spouse'), '00000000-0000-4000-8000-000000000002')
          ELSE created_by END,
        updated_at, is_deleted, visibility, title, attachment_type,
        linked_entity_type, linked_entity_id, file_name, mime_type,
        local_file_uri, provider, policy_number, notes, is_sample
      FROM attachments;
      DROP TABLE attachments;
      ALTER TABLE attachments_v2 RENAME TO attachments;

      CREATE TABLE household_members_v2 (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
        color TEXT NOT NULL DEFAULT '#96600F',
        joined_at TEXT NOT NULL,
        auth_user_id TEXT,
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
      );
      INSERT INTO household_members_v2 SELECT
        id, household_id,
        CASE created_by
          WHEN 'me' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'me'), '00000000-0000-4000-8000-000000000001')
          WHEN 'spouse' THEN COALESCE((SELECT id FROM household_members WHERE member_key = 'spouse'), '00000000-0000-4000-8000-000000000002')
          ELSE created_by END,
        updated_at, is_deleted, visibility, display_name,
        CASE role WHEN 'partner' THEN 'member' ELSE role END,
        CASE is_deleted WHEN 1 THEN 'removed' ELSE 'active' END,
        CASE member_key WHEN 'spouse' THEN '#0F766E' ELSE '#96600F' END,
        updated_at, NULL
      FROM household_members;
      DROP TABLE household_members;
      ALTER TABLE household_members_v2 RENAME TO household_members;

      CREATE INDEX IF NOT EXISTS idx_accounts_household_updated ON accounts (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_categories_household_updated ON categories (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_transactions_household_date ON transactions (household_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_transactions_household_updated ON transactions (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_transactions_trip ON transactions (trip_tag);
      CREATE INDEX IF NOT EXISTS idx_renewals_household_due ON recurring_renewals (household_id, next_due_date ASC);
      CREATE INDEX IF NOT EXISTS idx_renewals_household_updated ON recurring_renewals (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_attachments_linked ON attachments (linked_entity_type, linked_entity_id);
      CREATE INDEX IF NOT EXISTS idx_attachments_household_updated ON attachments (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_members_household_status ON household_members (household_id, status);
    `,
  },
  {
    version: 3,
    name: '003_reminders_and_vault_expiry',
    // #19: per-renewal reminder opt-out + vault document expiry.
    sql: `
      ALTER TABLE recurring_renewals ADD COLUMN reminders_enabled INTEGER NOT NULL DEFAULT 1 CHECK (reminders_enabled IN (0, 1));
      ALTER TABLE attachments ADD COLUMN expiry_date TEXT;
    `,
  },
  {
    version: 4,
    name: '004_category_budgets',
    // #18: monthly category budgets. member_id NULL = household budget
    // (Combined scope, shared spend); set = personal budget (that
    // member's scope only). Sync metadata on the table like every other.
    sql: `
      CREATE TABLE IF NOT EXISTS category_budgets (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        category_id TEXT NOT NULL,
        member_id TEXT,
        monthly_amount REAL NOT NULL CHECK (monthly_amount > 0),
        rollover INTEGER NOT NULL DEFAULT 0 CHECK (rollover IN (0, 1)),
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
        FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
        FOREIGN KEY (member_id) REFERENCES household_members(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_budgets_household_updated ON category_budgets (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_budgets_category_member ON category_budgets (category_id, member_id);
    `,
  },
  {
    version: 5,
    name: '005_tags_splits_templates',
    // #20: tags + split lines as JSON columns on transactions (documented
    // in docs/SCHEMA.md), recurring_templates table with sync metadata.
    sql: `
      ALTER TABLE transactions ADD COLUMN tags TEXT;
      ALTER TABLE transactions ADD COLUMN split_lines TEXT;
      CREATE TABLE IF NOT EXISTS recurring_templates (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        account_id TEXT NOT NULL,
        category_id TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        amount REAL NOT NULL CHECK (amount > 0),
        title TEXT NOT NULL,
        notes TEXT,
        tags TEXT,
        frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'monthly')),
        next_due_date TEXT NOT NULL,
        last_confirmed_at TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE RESTRICT,
        FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_templates_household_due ON recurring_templates (household_id, next_due_date);
    `,
  },
  {
    version: 6,
    name: '006_goals_networth',
    // #22: savings goals + manual contributions, manual wealth items,
    // dated net-worth snapshots. member_id NULL = household (Combined),
    // set = personal (that member's scope, private) like budgets.
    sql: `
      CREATE TABLE IF NOT EXISTS savings_goals (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        name TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT 'flag-outline',
        target_amount REAL NOT NULL CHECK (target_amount > 0),
        target_date TEXT,
        member_id TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
        started_at TEXT NOT NULL,
        completed_at TEXT,
        notes TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
        FOREIGN KEY (member_id) REFERENCES household_members(id) ON DELETE SET NULL
      );
      CREATE TABLE IF NOT EXISTS goal_contributions (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        goal_id TEXT NOT NULL,
        amount REAL NOT NULL CHECK (amount != 0),
        occurred_at TEXT NOT NULL,
        note TEXT,
        transaction_id TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
        FOREIGN KEY (goal_id) REFERENCES savings_goals(id) ON DELETE CASCADE,
        FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE SET NULL
      );
      CREATE TABLE IF NOT EXISTS wealth_items (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('asset', 'liability')),
        category TEXT NOT NULL,
        member_id TEXT,
        value REAL NOT NULL CHECK (value >= 0),
        as_of_date TEXT NOT NULL,
        notes TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
        FOREIGN KEY (member_id) REFERENCES household_members(id) ON DELETE SET NULL
      );
      CREATE TABLE IF NOT EXISTS net_worth_snapshots (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        member_id TEXT,
        snapshot_date TEXT NOT NULL,
        assets_total REAL NOT NULL,
        liabilities_total REAL NOT NULL,
        net_worth REAL NOT NULL,
        breakdown TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
        FOREIGN KEY (member_id) REFERENCES household_members(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_goals_household_updated ON savings_goals (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_contributions_goal ON goal_contributions (goal_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_wealth_household_updated ON wealth_items (household_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_snapshots_scope_date ON net_worth_snapshots (member_id, snapshot_date);
    `,
  },
  {
    version: 7,
    name: '007_member_profiles',
    // #34: optional display-only member_label (free text, never read by
    // scope/permission/aggregate logic) + explicit is_placeholder flag
    // (person in the ledger with no login/device yet; claim is #37).
    // Existing non-owner members default to placeholder (no login exists
    // yet); the owner uses this device.
    sql: `
      ALTER TABLE household_members ADD COLUMN member_label TEXT NOT NULL DEFAULT '';
      ALTER TABLE household_members ADD COLUMN is_placeholder INTEGER NOT NULL DEFAULT 1 CHECK (is_placeholder IN (0, 1));
      UPDATE household_members SET is_placeholder = 0 WHERE role = 'owner' OR auth_user_id IS NOT NULL;
    `,
  },
  {
    version: 8,
    name: '008_workspaces',
    // #35 (ADR-003): households become workspaces. Additive only — the
    // existing household row becomes the first workspace (type household,
    // active) and every domain row already carries its id as
    // household_id, so no data row is rewritten and nothing can be lost.
    // household_members.person_id links the same person across
    // workspaces; existing members are their own person until linked.
    sql: `
      ALTER TABLE households ADD COLUMN workspace_type TEXT NOT NULL DEFAULT 'household'
        CHECK (workspace_type IN ('household', 'group', 'company'));
      ALTER TABLE households ADD COLUMN icon TEXT NOT NULL DEFAULT 'home-outline';
      ALTER TABLE households ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'archived'));
      ALTER TABLE households ADD COLUMN archived_at TEXT;
      ALTER TABLE household_members ADD COLUMN person_id TEXT;
      UPDATE household_members SET person_id = id WHERE person_id IS NULL;
      CREATE INDEX IF NOT EXISTS idx_members_person ON household_members (person_id);
      CREATE INDEX IF NOT EXISTS idx_households_status ON households (status, is_deleted);
    `,
  },
  {
    version: 9,
    name: '009_capabilities_audit_approver',
    // #36: append-only audit_log (sync metadata like every domain table;
    // created_by = actor; detail never carries entry content/amounts)
    // + household_members.submits_to_member_id approver pointer (same
    // workspace, no cycles — validated in src/utils/capabilities.ts).
    // Additive only: existing rows get an empty log / null approver.
    sql: `
      ALTER TABLE household_members ADD COLUMN submits_to_member_id TEXT;
      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        action TEXT NOT NULL CHECK (action IN (
          'member_added', 'member_role_changed', 'member_removed',
          'member_approver_changed', 'workspace_created',
          'workspace_archived', 'workspace_restored',
          'backup_exported', 'backup_imported'
        )),
        target_type TEXT NOT NULL CHECK (target_type IN ('member', 'workspace', 'backup')),
        target_id TEXT,
        detail TEXT,
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_audit_household_updated ON audit_log (household_id, updated_at);
    `,
  },
  {
    version: 10,
    name: '010_member_lifecycle',
    // #40: member lifecycle statuses active/inactive/left/removed +
    // status_changed_at, and lifecycle audit actions. SQLite cannot
    // widen a CHECK in place, so both tables are recreated with every
    // row copied across (lossless; runs with foreign_keys OFF, see
    // sqliteRepository migration runner). History/attribution rows in
    // every other table are untouched.
    sql: `
      CREATE TABLE household_members_v10 (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'left', 'removed')),
        status_changed_at TEXT,
        color TEXT NOT NULL DEFAULT '#96600F',
        joined_at TEXT NOT NULL,
        auth_user_id TEXT,
        member_label TEXT NOT NULL DEFAULT '',
        is_placeholder INTEGER NOT NULL DEFAULT 1 CHECK (is_placeholder IN (0, 1)),
        person_id TEXT,
        submits_to_member_id TEXT,
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
      );
      INSERT INTO household_members_v10 (
        id, household_id, created_by, updated_at, is_deleted, visibility,
        display_name, role, status, status_changed_at, color, joined_at,
        auth_user_id, member_label, is_placeholder, person_id, submits_to_member_id
      ) SELECT
        id, household_id, created_by, updated_at, is_deleted, visibility,
        display_name, role, status, NULL, color, joined_at,
        auth_user_id, member_label, is_placeholder, person_id, submits_to_member_id
      FROM household_members;
      DROP TABLE household_members;
      ALTER TABLE household_members_v10 RENAME TO household_members;
      CREATE INDEX IF NOT EXISTS idx_members_household_status ON household_members (household_id, status);
      CREATE INDEX IF NOT EXISTS idx_members_person ON household_members (person_id);

      CREATE TABLE audit_log_v10 (
        id TEXT PRIMARY KEY NOT NULL,
        household_id TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
        updated_at TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
        action TEXT NOT NULL CHECK (action IN (
          'member_added', 'member_role_changed', 'member_removed',
          'member_deactivated', 'member_reactivated', 'member_left',
          'ownership_transferred', 'member_approver_changed',
          'workspace_created', 'workspace_archived', 'workspace_restored',
          'backup_exported', 'backup_imported'
        )),
        target_type TEXT NOT NULL CHECK (target_type IN ('member', 'workspace', 'backup')),
        target_id TEXT,
        detail TEXT,
        FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
      );
      INSERT INTO audit_log_v10 SELECT * FROM audit_log;
      DROP TABLE audit_log;
      ALTER TABLE audit_log_v10 RENAME TO audit_log;
      CREATE INDEX IF NOT EXISTS idx_audit_household_updated ON audit_log (household_id, updated_at);
    `,
  },
];

export const CURRENT_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;
