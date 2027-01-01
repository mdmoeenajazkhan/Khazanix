/**
 * Member identity (M1): a household member's UUID (`household_members.id`).
 * The legacy fixed keys 'me' | 'spouse' were retired in schema v2; existing
 * installs and v1 backups are migrated by mapping them to member UUIDs.
 */
export type MemberId = string;
/** Roles (decision D-2). Exactly one active owner per household. */
export type MemberRole = 'owner' | 'admin' | 'member' | 'viewer';
/** Lifecycle (#40): active -> inactive (reactivatable) -> left/removed (history retained). */
export type MemberStatus = 'active' | 'inactive' | 'left' | 'removed';
/** Device-only appearance choice (DESIGN.md §4.1); never synced. */
export type ThemePreference = 'system' | 'light' | 'dark';
export type Visibility = 'shared' | 'private';
/** Workspace kind (#35): drives defaults/templates/copy, same engine. */
export type WorkspaceType = 'household' | 'group' | 'company';
export type WorkspaceStatus = 'active' | 'archived';
/** 'combined' (shared only, D-7) or a member UUID for that member's view. */
export type FilterScope = 'combined' | MemberId;

export type AccountType = 'bank' | 'credit_card' | 'cash' | 'upi';
export type CategoryKind = 'income' | 'expense';
export type TransactionType = 'income' | 'expense';
export type RenewalFrequency = 'monthly' | 'quarterly' | 'half_yearly' | 'annual';
export type TemplateFrequency = 'weekly' | 'monthly';
export type GoalStatus = 'active' | 'completed' | 'archived';
export type WealthKind = 'asset' | 'liability';
export type WealthCategory =
  | 'fd' | 'ppf_epf' | 'mutual_funds' | 'stocks' | 'gold' | 'property' | 'other_asset'
  | 'home_loan' | 'car_loan' | 'personal_loan' | 'card_due' | 'other_liability';
export type AttachmentType = 'receipt' | 'policy' | 'invoice' | 'note';
export type LinkedEntityType = 'transaction' | 'renewal';

/**
 * Sync-ready metadata present on EVERY record in EVERY domain table.
 * Matches docs/SCHEMA.md and supabase/migrations/001_init.sql.
 */
export interface SyncMetadata {
  id: string; // Client-generated UUID (never auto-increment integers)
  household_id: string; // Default 'local-household' in Phase 1
  created_by: MemberId; // household_members.id (UUID)
  updated_at: string; // ISO UTC timestamp
  is_deleted: 0 | 1; // Soft-delete flag (0 = active, 1 = deleted)
  visibility: Visibility; // 'shared' | 'private'
}

/**
 * A workspace (#35). The table/field names stay `households`/`household_id`
 * (ADR-003): every domain row already carries household_id, so that value
 * IS the workspace id and the single-household -> workspace migration is
 * additive only. The workspace row's own id equals its household_id.
 */
export interface Household extends SyncMetadata {
  name: string;
  currency_code: string;
  currency_symbol: string;
  workspace_type: WorkspaceType;
  /** Ionicons name shown in the switcher. */
  icon: string;
  /** Archived = read-only, restorable, never hard-deleted with history. */
  status: WorkspaceStatus;
  archived_at: string | null;
}
/** Preferred name in new code; same row as Household (ADR-003). */
export type Workspace = Household;

export interface HouseholdMember extends SyncMetadata {
  display_name: string;
  /**
   * Optional free-text label chosen by the household (e.g. Amma,
   * Flatmate, Accounts) (#34). Display only: no scope, permission or
   * aggregate logic may read it. Empty string = no label.
   */
  member_label: string;
  /**
   * 1 = placeholder member: a person in the ledger with no login/device
   * of their own yet (#34). Entries/budgets/goals can be attributed to
   * them; claim-on-invite is #37. Owner is never a placeholder.
   */
  is_placeholder: 0 | 1;
  role: MemberRole;
  /**
   * Person identity across workspaces (#35, ADR-003): a member row is a
   * MEMBERSHIP in one workspace; the same person in Home/Parents/Company
   * has one membership row per workspace (own role each) sharing one
   * person_id. Placeholder people get their own person_id too, so a later
   * claim-on-invite (#37) can link auth_user_id without merging rows.
   */
  person_id: string;
  status: MemberStatus;
  /** When status last changed (#40); null on pre-v10 rows until touched. */
  status_changed_at?: string | null;
  /** Avatar colour from the member palette (src/utils/members.ts). */
  color: string;
  joined_at: string; // ISO UTC
  /** Future Supabase auth link (M2); always null in M1 local-only model. */
  auth_user_id: string | null;
  /**
   * Approver pointer (#36 groundwork for #38): the member in the SAME
   * workspace this member submits to. Null = no approver set. Owner/admin
   * set it; validated same-workspace, not self, no cycles. No approval
   * workflow reads it yet.
   */
  submits_to_member_id: MemberId | null;
}

/** Audit events recorded locally (#36). Append-only; see src/utils/audit.ts. */
export type AuditAction =
  | 'member_added'
  | 'member_role_changed'
  | 'member_removed'
  | 'member_deactivated'
  | 'member_reactivated'
  | 'member_left'
  | 'ownership_transferred'
  | 'member_approver_changed'
  | 'workspace_created'
  | 'workspace_archived'
  | 'workspace_restored'
  | 'backup_exported'
  | 'backup_imported';
export type AuditTargetType = 'member' | 'workspace' | 'backup';

/**
 * One append-only audit row (#36). Carries the full sync metadata like
 * every domain table (created_by = the actor), but NEVER entry content:
 * no titles, amounts, notes or account details — only who did what kind
 * of thing, to which member/workspace, and a short plain detail such as
 * a role change ("member to admin") or an export scope.
 */
export interface AuditLogEntry extends SyncMetadata {
  action: AuditAction;
  target_type: AuditTargetType;
  target_id: string | null;
  detail: string | null;
}

export interface Account extends SyncMetadata {
  name: string;
  type: AccountType;
  institution: string | null;
  opening_balance: number;
  last4: string | null;
  is_sample: 0 | 1;
}

export interface Category extends SyncMetadata {
  name: string;
  parent_id: string | null;
  kind: CategoryKind;
  icon: string;
  color: string;
  is_sample: 0 | 1;
}

export interface SplitLine { category_id: string; amount: number; note?: string | null; }
export interface Transaction extends SyncMetadata {
  account_id: string;
  category_id: string;
  type: TransactionType;
  amount: number;
  occurred_at: string; // YYYY-MM-DD
  title: string;
  notes: string | null;
  trip_tag: string | null;
  renewal_id: string | null;
  /** Free-form tags (#20), normalised lowercase without '#'. */
  tags?: string[];
  /** Split lines (#20) summing exactly to amount; empty/absent = not split. Parent category_id = first line. */
  split_lines?: SplitLine[];
  is_sample: 0 | 1;
}

export interface RecurringRenewal extends SyncMetadata {
  title: string;
  category_id: string;
  account_id: string | null;
  amount: number;
  frequency: RenewalFrequency;
  next_due_date: string; // YYYY-MM-DD
  auto_debit: 0 | 1;
  provider: string | null;
  policy_number: string | null;
  notes: string | null;
  last_paid_at: string | null;
  /** Per-renewal reminder opt-out (#19); undefined/1 = reminders on. */
  reminders_enabled?: 0 | 1;
  is_sample: 0 | 1;
}

/**
 * Monthly category budget (#18). `member_id = null` is the household
 * budget, evaluated in Combined scope against shared spend only; a
 * member budget is evaluated only in that member's scope against their
 * own spend (shared + private). The two never mix, so nothing is
 * double-counted. Parent-category budgets include child spend.
 */
export interface CategoryBudget extends SyncMetadata {
  category_id: string;
  member_id: MemberId | null;
  monthly_amount: number;
  /** Carry last month's unspent amount into this month when 1. */
  rollover: 0 | 1;
  is_sample: 0 | 1;
}

/** Recurring entry template (#20): generates drafts for confirm, never posts silently. */
export interface RecurringTemplate extends SyncMetadata {
  account_id: string; category_id: string; type: TransactionType; amount: number;
  title: string; notes: string | null; tags: string[]; frequency: TemplateFrequency;
  next_due_date: string; last_confirmed_at: string | null; is_sample: 0 | 1;
}
/**
 * Savings goal (#22). `member_id = null` is a household goal (Combined
 * scope, shared contributions); set = personal (only that member's
 * scope, private). Mirrors the #18 budget scope model.
 */
export interface SavingsGoal extends SyncMetadata {
  name: string;
  icon: string;
  target_amount: number;
  target_date: string | null; // YYYY-MM-DD
  member_id: MemberId | null;
  status: GoalStatus;
  started_at: string; // YYYY-MM-DD, for pace
  completed_at: string | null;
  notes: string | null;
  is_sample: 0 | 1;
}

/** Manual goal contribution (#22). A linked entry is a reference only. */
export interface GoalContribution extends SyncMetadata {
  goal_id: string;
  amount: number;
  occurred_at: string; // YYYY-MM-DD
  note: string | null;
  transaction_id: string | null;
  is_sample: 0 | 1;
}

/** Manual net-worth entry (#22): user-typed value, never a live price. */
export interface WealthItem extends SyncMetadata {
  name: string;
  kind: WealthKind;
  category: WealthCategory;
  member_id: MemberId | null;
  value: number;
  as_of_date: string; // YYYY-MM-DD the value was last checked
  notes: string | null;
  is_sample: 0 | 1;
}

export interface NetWorthBreakdown {
  account_assets: number;
  card_liabilities: number;
  manual_assets: number;
  manual_liabilities: number;
}

/** Dated net-worth snapshot (#22) for history/delta in one scope. */
export interface NetWorthSnapshot extends SyncMetadata {
  member_id: MemberId | null;
  snapshot_date: string; // YYYY-MM-DD
  assets_total: number;
  liabilities_total: number;
  net_worth: number;
  breakdown: NetWorthBreakdown;
  is_sample: 0 | 1;
}

export interface Attachment extends SyncMetadata {
  title: string;
  attachment_type: AttachmentType;
  linked_entity_type: LinkedEntityType | null;
  linked_entity_id: string | null;
  file_name: string | null;
  mime_type: string | null;
  local_file_uri: string | null;
  provider: string | null;
  policy_number: string | null;
  notes: string | null;
  /** Document expiry YYYY-MM-DD (#19); null/undefined = no expiry tracked. */
  expiry_date?: string | null;
  is_sample: 0 | 1;
}

/** Device-only preferences (stored locally in KV store, never synced as financial rows). */
export interface DevicePreferences {
  last_used_account_id: string | null;
  /** Who is holding this device in the active workspace (device-only). */
  active_member_id: MemberId;
  /** Active workspace on this device (#35); persisted across launches. */
  active_workspace_id: string;
  /** Remembered active member per workspace, restored on switch (#35). */
  active_member_by_workspace: Record<string, MemberId>;
  biometric_lock_enabled: boolean;
  has_initialized_seed: boolean;
  /** UI-4/D4: first-run onboarding completed or skipped (device-only). */
  has_completed_onboarding: boolean;
  theme_preference: ThemePreference;
  /** Learned description -> category rules for capture/import (#17). */
  category_rules: { match: string; category_id: string; workspace_id?: string }[];
  /** Local renewal reminders on this device (#19); off until user enables. */
  reminders_enabled: boolean;
  /** Last backup export on this device, ISO UTC (#21); null = never. */
  last_backup_at: string | null;
}

export interface DatabaseSnapshot {
  households: Household[];
  household_members: HouseholdMember[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  recurring_renewals: RecurringRenewal[];
  attachments: Attachment[];
  category_budgets: CategoryBudget[];
  recurring_templates: RecurringTemplate[];
  savings_goals: SavingsGoal[];
  goal_contributions: GoalContribution[];
  wealth_items: WealthItem[];
  net_worth_snapshots: NetWorthSnapshot[];
  /** Append-only audit log (#36, schema/backup v9; older data = empty). */
  audit_log: AuditLogEntry[];
}

export interface BackupPayload {
  schema_version: number;
  app_version: string;
  exported_at: string;
  /** Workspace the export was made from (active workspace at export). */
  household_id: string;
  /** v8+ (#35): 'all' = every workspace on the device; 'workspace' = one. */
  scope?: 'all' | 'workspace';
  tables: DatabaseSnapshot;
}

export interface CurrencyOption {
  code: string;
  symbol: string;
  label: string;
  locale: string;
}

export interface CategoryBreakdownItem {
  categoryId: string;
  categoryName: string;
  color: string;
  icon: string;
  amount: number;
  percentage: number;
}

export interface DashboardMetrics {
  totalIncome: number;
  totalExpenses: number;
  netCashFlow: number;
  monthlyReserveNeeded: number;
  categoryBreakdown: CategoryBreakdownItem[];
  upcomingRenewals60d: RecurringRenewal[];
  upcomingRenewalsTotal60d: number;
}

export const DEFAULT_HOUSEHOLD_ID = 'local-household';
/** Stable id of the seeded owner member; legacy 'me' migrates to this. */
export const DEFAULT_OWNER_MEMBER_ID = '00000000-0000-4000-8000-000000000001';
/** Stable id of the legacy second member; legacy 'spouse' migrates to this. */
export const DEFAULT_SECOND_MEMBER_ID = '00000000-0000-4000-8000-000000000002';

export const CURRENCY_OPTIONS: CurrencyOption[] = [
  { code: 'INR', symbol: '₹', label: 'Indian Rupee (INR)', locale: 'en-IN' },
  { code: 'USD', symbol: '$', label: 'US Dollar (USD)', locale: 'en-US' },
  { code: 'EUR', symbol: '€', label: 'Euro (EUR)', locale: 'en-IE' },
  { code: 'GBP', symbol: '£', label: 'British Pound (GBP)', locale: 'en-GB' },
  { code: 'AED', symbol: 'د.إ', label: 'UAE Dirham (AED)', locale: 'en-AE' },
];
