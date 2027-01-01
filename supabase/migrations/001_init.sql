-- Khazanix Supabase Schema Draft (Phase 2/3 Cloud Sync Migration)
-- Mirrors the local-first expo-sqlite schema in src/db/schema.ts (v9, #35 workspaces ADR-003, #36 capabilities/audit/approver) and docs/SCHEMA.md.
-- Apply via Supabase CLI (`supabase db push`) when enabling cloud sync.
-- IMPORTANT: Never bypass Row-Level Security (RLS) from client apps.

create extension if not exists "pgcrypto";

-- Enum-like checks kept as text constraints for simple cross-engine parity with SQLite.

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  name text not null,
  currency_code text not null default 'INR',
  currency_symbol text not null default '₹',
  -- #35: households IS the workspace table; household_id everywhere is
  -- the workspace id. Type drives defaults/templates/copy, same engine.
  workspace_type text not null default 'household'
    check (workspace_type in ('household', 'group', 'company')),
  icon text not null default 'home-outline',
  -- Archived = read-only, restorable, never hard-deleted with history.
  status text not null default 'active' check (status in ('active', 'archived')),
  archived_at timestamptz,
  owner_user_id uuid references auth.users(id) on delete set null
);

create table if not exists public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  display_name text not null,
  -- #34: optional free-text label (e.g. Amma, Flatmate, Accounts).
  -- Display only: no RLS policy or logic may read it.
  member_label text not null default '',
  -- #34: 1 = placeholder member (in the ledger, no login/device yet;
  -- auth_user_id is null until claimed on invite accept, #37).
  is_placeholder smallint not null default 1 check (is_placeholder in (0, 1)),
  role text not null check (role in ('owner', 'admin', 'member', 'viewer')) default 'member',
  status text not null default 'active' check (status in ('active', 'inactive', 'left', 'removed')),
  status_changed_at timestamptz,
  color text not null default '#0F766E',
  joined_at timestamptz not null default now(),
  auth_user_id uuid references auth.users(id) on delete set null,
  -- #36 approver pointer (same workspace, no cycles; workflow is #38).
  submits_to_member_id uuid references public.household_members(id) on delete set null
);

create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  name text not null,
  type text not null check (type in ('bank', 'credit_card', 'cash', 'upi')),
  institution text,
  opening_balance numeric(14, 2) not null default 0,
  last4 text,
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  name text not null,
  parent_id uuid references public.categories(id) on delete set null,
  kind text not null check (kind in ('income', 'expense')),
  icon text not null default 'tag',
  color text not null default '#38BDF8',
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  account_id uuid not null references public.accounts(id) on delete restrict,
  category_id uuid not null references public.categories(id) on delete restrict,
  type text not null check (type in ('income', 'expense')),
  amount numeric(14, 2) not null check (amount > 0),
  occurred_at date not null,
  title text not null,
  notes text,
  trip_tag text,
  renewal_id uuid,
  tags jsonb not null default '[]'::jsonb,
  split_lines jsonb not null default '[]'::jsonb,
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);

create table if not exists public.recurring_renewals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  title text not null,
  category_id uuid not null references public.categories(id) on delete restrict,
  account_id uuid references public.accounts(id) on delete set null,
  amount numeric(14, 2) not null check (amount > 0),
  frequency text not null check (frequency in ('monthly', 'quarterly', 'half_yearly', 'annual')),
  next_due_date date not null,
  auto_debit smallint not null default 0 check (auto_debit in (0, 1)),
  provider text,
  policy_number text,
  notes text,
  last_paid_at date,
  reminders_enabled smallint not null default 1 check (reminders_enabled in (0, 1)),
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);

alter table public.transactions
  add constraint fk_transactions_renewal
  foreign key (renewal_id) references public.recurring_renewals(id) on delete set null;

create table if not exists public.attachments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  title text not null,
  attachment_type text not null check (attachment_type in ('receipt', 'policy', 'invoice', 'note')),
  linked_entity_type text check (linked_entity_type in ('transaction', 'renewal')),
  linked_entity_id uuid,
  file_name text,
  mime_type text,
  local_file_uri text,
  storage_path text, -- Populated in Phase 2/3 when uploaded to private Supabase Storage bucket
  provider text,
  policy_number text,
  notes text,
  expiry_date date,
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);

-- Indexes for delta sync (`updated_at > last_synced_at`) and UI filters
create index if not exists idx_accounts_household_updated on public.accounts (household_id, updated_at);
create index if not exists idx_categories_household_updated on public.categories (household_id, updated_at);
create index if not exists idx_transactions_household_updated on public.transactions (household_id, updated_at);
create index if not exists idx_transactions_household_date on public.transactions (household_id, occurred_at desc);
create index if not exists idx_renewals_household_updated on public.recurring_renewals (household_id, updated_at);
create index if not exists idx_renewals_household_due on public.recurring_renewals (household_id, next_due_date asc);
create index if not exists idx_attachments_household_updated on public.attachments (household_id, updated_at);

-- Category budgets (#18, local schema v4). member_id null = household
-- budget (Combined/shared); set = personal budget for that member.
create table if not exists public.category_budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  category_id uuid not null references public.categories(id) on delete restrict,
  member_id uuid references public.household_members(id) on delete set null,
  monthly_amount numeric(14,2) not null check (monthly_amount > 0),
  rollover smallint not null default 0 check (rollover in (0, 1)),
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);
create index if not exists idx_budgets_household_updated on public.category_budgets (household_id, updated_at);
create index if not exists idx_budgets_category_member on public.category_budgets (category_id, member_id);

-- #20 recurring entry templates (drafts for user confirm, never silent posting)
create table if not exists public.recurring_templates (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  account_id uuid not null references public.accounts(id) on delete restrict,
  category_id uuid not null references public.categories(id) on delete restrict,
  type text not null check (type in ('income', 'expense')),
  amount numeric(14,2) not null check (amount > 0),
  title text not null,
  notes text,
  tags jsonb not null default '[]'::jsonb,
  frequency text not null check (frequency in ('weekly', 'monthly')),
  next_due_date date not null,
  last_confirmed_at date,
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);
create index if not exists idx_templates_household_due on public.recurring_templates (household_id, next_due_date);
-- #22 goals, contributions, manual wealth items, net-worth snapshots
-- (local schema v6). member_id null = household; set = personal/private.
create table if not exists public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  name text not null,
  icon text not null default 'flag-outline',
  target_amount numeric(14,2) not null check (target_amount > 0),
  target_date date,
  member_id uuid references public.household_members(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'completed', 'archived')),
  started_at date not null,
  completed_at date,
  notes text,
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);
create table if not exists public.goal_contributions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  goal_id uuid not null references public.savings_goals(id) on delete cascade,
  amount numeric(14,2) not null check (amount != 0),
  occurred_at date not null,
  note text,
  transaction_id uuid references public.transactions(id) on delete set null,
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);
create table if not exists public.wealth_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  name text not null,
  kind text not null check (kind in ('asset', 'liability')),
  category text not null,
  member_id uuid references public.household_members(id) on delete set null,
  value numeric(14,2) not null check (value >= 0),
  as_of_date date not null,
  notes text,
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);
create table if not exists public.net_worth_snapshots (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null, -- household_members.id (member UUID, ADR-002)
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  member_id uuid references public.household_members(id) on delete set null,
  snapshot_date date not null,
  assets_total numeric(14,2) not null,
  liabilities_total numeric(14,2) not null,
  net_worth numeric(14,2) not null,
  breakdown jsonb not null default '{}'::jsonb,
  is_sample smallint not null default 0 check (is_sample in (0, 1))
);
create index if not exists idx_goals_household_updated on public.savings_goals (household_id, updated_at);
create index if not exists idx_contributions_goal on public.goal_contributions (goal_id, occurred_at desc);
create index if not exists idx_wealth_household_updated on public.wealth_items (household_id, updated_at);
create index if not exists idx_snapshots_scope_date on public.net_worth_snapshots (member_id, snapshot_date);

-- #36 append-only audit log (created_by = actor; detail never carries
-- entry titles/amounts). No update/delete RLS policies by design.
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null,
  updated_at timestamptz not null default now(),
  is_deleted smallint not null default 0 check (is_deleted in (0, 1)),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  action text not null check (action in (
    'member_added', 'member_role_changed', 'member_removed',
    'member_deactivated', 'member_reactivated', 'member_left',
    'ownership_transferred',
    'member_approver_changed', 'workspace_created',
    'workspace_archived', 'workspace_restored',
    'backup_exported', 'backup_imported'
  )),
  target_type text not null check (target_type in ('member', 'workspace', 'backup')),
  target_id uuid,
  detail text
);
create index if not exists idx_audit_household_updated on public.audit_log (household_id, updated_at);


-- =============================================================================
-- Helper Functions for Row-Level Security (RLS)
-- =============================================================================

create or replace function public.is_household_member(target_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.household_members hm
    where hm.household_id = target_household_id
      and hm.auth_user_id = auth.uid()
      and hm.is_deleted = 0
  );
$$;

create or replace function public.current_member_id(target_household_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select hm.id
  from public.household_members hm
  where hm.household_id = target_household_id
    and hm.auth_user_id = auth.uid()
    and hm.is_deleted = 0
  limit 1;
$$;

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

-- =============================================================================
-- Enable RLS on ALL tables
-- =============================================================================

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.accounts enable row level security;
alter table public.categories enable row level security;
alter table public.transactions enable row level security;
alter table public.recurring_renewals enable row level security;
alter table public.attachments enable row level security;
alter table public.category_budgets enable row level security;
alter table public.recurring_templates enable row level security;
alter table public.savings_goals enable row level security;
alter table public.goal_contributions enable row level security;
alter table public.wealth_items enable row level security;
alter table public.net_worth_snapshots enable row level security;
alter table public.audit_log enable row level security;

-- Households: members can read; owner can update
create policy "households_select_member"
  on public.households for select
  using (public.is_household_member(id) or owner_user_id = auth.uid());

create policy "households_insert_owner"
  on public.households for insert
  with check (owner_user_id = auth.uid());

create policy "households_update_owner"
  on public.households for update
  using (owner_user_id = auth.uid())
  with check (owner_user_id = auth.uid());

-- Household members: members can read all non-deleted members in their household
create policy "household_members_select_member"
  on public.household_members for select
  using (public.is_household_member(household_id) or auth_user_id = auth.uid());

create policy "household_members_insert_owner"
  on public.household_members for insert
  with check (
    exists (
      select 1 from public.households h
      where h.id = household_id and h.owner_user_id = auth.uid()
    )
  );

create policy "household_members_update_self_or_owner"
  on public.household_members for update
  using (
    auth_user_id = auth.uid()
    or exists (
      select 1 from public.households h
      where h.id = household_id and h.owner_user_id = auth.uid()
    )
  );

-- Domain tables policy template:
--   - SELECT: household members see `visibility = 'shared'`; `private` rows only to their creator (`created_by = current_member_id`)
--   - INSERT: household members can insert rows tagged with their own `created_by`
--   - UPDATE: household members can update `shared` rows or their own `private` rows (supports soft delete via `is_deleted = 1`)

-- Accounts
create policy "accounts_select_household"
  on public.accounts for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );

create policy "accounts_insert_member"
  on public.accounts for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );

create policy "accounts_update_member"
  on public.accounts for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- Categories
create policy "categories_select_household"
  on public.categories for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );

create policy "categories_insert_member"
  on public.categories for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );

create policy "categories_update_member"
  on public.categories for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- Transactions
create policy "transactions_select_household"
  on public.transactions for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );

create policy "transactions_insert_member"
  on public.transactions for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );

create policy "transactions_update_member"
  on public.transactions for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- Recurring renewals
create policy "renewals_select_household"
  on public.recurring_renewals for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );

create policy "renewals_insert_member"
  on public.recurring_renewals for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );

create policy "renewals_update_member"
  on public.recurring_renewals for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- Attachments (receipts & policy vault metadata)
create policy "attachments_select_household"
  on public.attachments for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );

create policy "attachments_insert_member"
  on public.attachments for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );

create policy "attachments_update_member"
  on public.attachments for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- Category budgets (household shared; personal budgets private to creator)
create policy "category_budgets_select_household"
  on public.category_budgets for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );

create policy "category_budgets_insert_member"
  on public.category_budgets for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );

create policy "category_budgets_update_member"
  on public.category_budgets for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- Recurring templates (shared household; private templates creator-only)
create policy "recurring_templates_select_household"
  on public.recurring_templates for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );
create policy "recurring_templates_insert_member"
  on public.recurring_templates for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );
create policy "recurring_templates_update_member"
  on public.recurring_templates for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- savings_goals (household shared; personal/private creator-only)
create policy "savings_goals_select_household"
  on public.savings_goals for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );
create policy "savings_goals_insert_member"
  on public.savings_goals for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );
create policy "savings_goals_update_member"
  on public.savings_goals for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- goal_contributions (household shared; personal/private creator-only)
create policy "goal_contributions_select_household"
  on public.goal_contributions for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );
create policy "goal_contributions_insert_member"
  on public.goal_contributions for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );
create policy "goal_contributions_update_member"
  on public.goal_contributions for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- wealth_items (household shared; personal/private creator-only)
create policy "wealth_items_select_household"
  on public.wealth_items for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );
create policy "wealth_items_insert_member"
  on public.wealth_items for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );
create policy "wealth_items_update_member"
  on public.wealth_items for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- net_worth_snapshots (household shared; personal/private creator-only)
create policy "net_worth_snapshots_select_household"
  on public.net_worth_snapshots for select
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  );
create policy "net_worth_snapshots_insert_member"
  on public.net_worth_snapshots for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
  );
create policy "net_worth_snapshots_update_member"
  on public.net_worth_snapshots for update
  using (
    public.is_household_member(household_id)
    and (visibility = 'shared' or created_by = public.current_member_id(household_id))
  )
  with check (public.is_household_member(household_id));

-- audit_log (#36): owner/admin read; members append own actions only;
-- deliberately no update/delete policies (append-only).
create policy "audit_log_select_owner_admin"
  on public.audit_log for select
  using (public.current_member_role(household_id) in ('owner', 'admin'));
create policy "audit_log_insert_own_action"
  on public.audit_log for insert
  with check (
    public.is_household_member(household_id)
    and created_by = public.current_member_id(household_id)
    and is_deleted = 0
  );
