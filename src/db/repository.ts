import type {
  Account,
  AccountType,
  Attachment,
  AttachmentType,
  BackupPayload,
  CategoryBudget,
  DatabaseSnapshot,
  GoalContribution,
  GoalStatus,
  NetWorthBreakdown,
  NetWorthSnapshot,
  SavingsGoal,
  WealthCategory,
  WealthItem,
  WealthKind,
  DevicePreferences,
  LinkedEntityType,
  Household,
  HouseholdMember,
  MemberId,
  WorkspaceType,
  MemberRole,
  RecurringRenewal,
  RecurringTemplate,
  SplitLine,
  TemplateFrequency,
  RenewalFrequency,
  Transaction,
  TransactionType,
  Visibility,
} from '../types/domain';

export interface CreateTransactionInput {
  account_id: string;
  category_id: string;
  type: TransactionType;
  amount: number;
  occurred_at: string;
  title: string;
  notes?: string | null;
  trip_tag?: string | null;
  renewal_id?: string | null;
  tags?: string[];
  split_lines?: SplitLine[];
  created_by: MemberId;
  /** Active member performing the write (#36); defaults to created_by. */
  actorId?: MemberId;
  visibility?: Visibility;
}

export interface UpdateTransactionInput {
  id: string;
  /** Active member performing the edit (#36 capability guard). */
  actorId: MemberId;
  account_id: string;
  category_id: string;
  type: TransactionType;
  amount: number;
  occurred_at: string;
  title: string;
  notes?: string | null;
  trip_tag?: string | null;
  tags?: string[];
  split_lines?: SplitLine[];
  visibility?: Visibility;
}

export interface CreateRenewalInput {
  title: string;
  category_id: string;
  account_id?: string | null;
  amount: number;
  frequency: RenewalFrequency;
  next_due_date: string;
  auto_debit?: boolean;
  provider?: string | null;
  policy_number?: string | null;
  notes?: string | null;
  reminders_enabled?: boolean;
  created_by: MemberId;
  /** Active member performing the write (#36); defaults to created_by. */
  actorId?: MemberId;
  visibility?: Visibility;
}

export interface UpdateRenewalInput {
  id: string;
  /** Active member performing the edit (#36 capability guard). */
  actorId: MemberId;
  title: string;
  category_id: string;
  account_id?: string | null;
  amount: number;
  frequency: RenewalFrequency;
  next_due_date: string;
  auto_debit?: boolean;
  provider?: string | null;
  policy_number?: string | null;
  notes?: string | null;
  reminders_enabled?: boolean;
  visibility?: Visibility;
}

export interface CreateAttachmentInput {
  title: string;
  attachment_type: AttachmentType;
  linked_entity_type?: LinkedEntityType | null;
  linked_entity_id?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  local_file_uri?: string | null;
  provider?: string | null;
  policy_number?: string | null;
  notes?: string | null;
  expiry_date?: string | null;
  created_by: MemberId;
  /** Active member performing the write (#36); defaults to created_by. */
  actorId?: MemberId;
  visibility?: Visibility;
}

export interface UpdateAttachmentInput {
  id: string;
  /** Active member performing the edit (#36 capability guard). */
  actorId: MemberId;
  title: string;
  attachment_type: AttachmentType;
  linked_entity_type?: LinkedEntityType | null;
  linked_entity_id?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  local_file_uri?: string | null;
  provider?: string | null;
  policy_number?: string | null;
  notes?: string | null;
  expiry_date?: string | null;
  visibility?: Visibility;
}

export interface CreateAccountInput {
  name: string;
  type: AccountType;
  institution?: string | null;
  opening_balance?: number;
  last4?: string | null;
  created_by: MemberId;
  /** Active member performing the write (#36); defaults to created_by. */
  actorId?: MemberId;
  visibility?: Visibility;
}

export interface CreateBudgetInput {
  category_id: string;
  /** null = household budget (Combined); set = that member's personal budget. */
  member_id: MemberId | null;
  monthly_amount: number;
  rollover?: boolean;
  created_by: MemberId;
  actorId?: MemberId;
}

export interface UpdateBudgetInput {
  id: string;
  category_id: string;
  member_id: MemberId | null;
  monthly_amount: number;
  rollover?: boolean;
  actorId: MemberId;
}

export interface TemplateInput {
  account_id: string; category_id: string; type: TransactionType; amount: number;
  title: string; notes?: string | null; tags?: string[]; frequency: TemplateFrequency;
  next_due_date: string; created_by: MemberId; actorId?: MemberId; visibility?: Visibility;
}
export interface GoalInput {
  name: string; icon?: string; target_amount: number; target_date?: string | null;
  member_id: MemberId | null; notes?: string | null; created_by: MemberId; actorId?: MemberId;
}
export interface UpdateGoalInput extends GoalInput { id: string; status?: GoalStatus; }
export interface ContributionInput {
  goal_id: string; amount: number; occurred_at: string;
  note?: string | null; transaction_id?: string | null; created_by: MemberId; actorId?: MemberId;
}
export interface WealthInput {
  name: string; kind: WealthKind; category: WealthCategory; member_id: MemberId | null;
  value: number; as_of_date: string; notes?: string | null; created_by: MemberId; actorId?: MemberId;
}
export interface SnapshotInput {
  member_id: MemberId | null; snapshot_date: string;
  assets_total: number; liabilities_total: number; breakdown: NetWorthBreakdown;
  created_by: MemberId; actorId?: MemberId;
}
export interface MarkRenewalPaidOptions {
  renewalId: string;
  paidDate: string;
  createTransaction: boolean;
  accountId?: string;
  createdBy: MemberId;
  /** Active member marking paid (#36); defaults to createdBy. */
  actorId?: MemberId;
}

/**
 * Shared persistence contract implemented by expo-sqlite (iOS/Android)
 * and the localStorage fallback (Expo Web preview).
 */
export interface KhazanixRepository {
  initialize(): Promise<void>;
  getSnapshot(): Promise<DatabaseSnapshot>;
  getPreferences(): Promise<DevicePreferences>;
  updatePreferences(patch: Partial<DevicePreferences>): Promise<DevicePreferences>;

  /** Rename/re-currency the ACTIVE workspace; owner/admin only (#35). */
  updateHousehold(patch: {
    name?: string;
    currency_code?: string;
    currency_symbol?: string;
    actorId: MemberId;
  }): Promise<void>;
  /**
   * Workspaces (#35, ADR-003). Create/rename/archive/restore are gated to
   * owner/admin of the relevant workspace; archived = read-only and
   * restorable, never hard-deleted. Creating seeds the type's category
   * template and an owner membership for the creator (same person_id),
   * then switches to the new workspace. Switching persists the active
   * workspace + remembered active member per workspace.
   */
  createWorkspace(input: {
    name: string;
    type: WorkspaceType;
    icon?: string;
    actorId: MemberId;
  }): Promise<Household>;
  renameWorkspace(input: {
    id: string;
    name: string;
    icon?: string;
    actorId: MemberId;
  }): Promise<Household>;
  archiveWorkspace(input: { id: string; actorId: MemberId }): Promise<void>;
  restoreWorkspace(input: { id: string; actorId: MemberId }): Promise<void>;
  switchWorkspace(id: string): Promise<DevicePreferences>;
  /**
   * M1 members (local only; invites are M3). `actorId` is the active
   * member on this device: only owner/admin may add/change/remove, roles
   * are owner/admin/member/viewer with exactly one owner (D-2), and a
   * removed member is soft-deleted with their entries left attributed.
   */
  addMember(input: {
    name: string;
    role: Exclude<MemberRole, 'owner'>;
    actorId: MemberId;
    /** Optional display-only label (#34); never read by logic. */
    member_label?: string;
    /** Default 1: no login/device yet (#34). */
    is_placeholder?: 0 | 1;
    /** Approver pointer (#36); same workspace, no cycles. */
    submits_to_member_id?: MemberId | null;
  }): Promise<HouseholdMember>;
  updateMember(input: {
    id: MemberId;
    actorId: MemberId;
    display_name?: string;
    role?: MemberRole;
    member_label?: string;
    is_placeholder?: 0 | 1;
    /** Approver pointer (#36); null clears it. */
    submits_to_member_id?: MemberId | null;
  }): Promise<HouseholdMember>;
  removeMember(input: { id: MemberId; actorId: MemberId }): Promise<void>;
  /** #40 lifecycle: inactive keeps history, excluded from pickers/scopes. */
  deactivateMember(input: { id: MemberId; actorId: MemberId }): Promise<void>;
  /** #40: inactive/left/removed member returns to active. */
  reactivateMember(input: { id: MemberId; actorId: MemberId }): Promise<void>;
  /** #40: self-only leave; owner must transfer ownership first. */
  leaveWorkspace(input: { id: MemberId; actorId: MemberId }): Promise<void>;
  /** #40: owner-only; old owner becomes admin, exactly one owner. */
  transferOwnership(input: { newOwnerId: MemberId; actorId: MemberId }): Promise<void>;
  updateMemberName(memberId: MemberId, displayName: string, actorId: MemberId): Promise<void>;

  createAccount(input: CreateAccountInput): Promise<Account>;

  createTransaction(input: CreateTransactionInput): Promise<Transaction>;
  /** Edit preserving id/household_id/created_by; refreshes updated_at. */
  updateTransaction(input: UpdateTransactionInput): Promise<Transaction>;
  softDeleteTransaction(id: string, actorId: MemberId): Promise<void>;
  /** Undo a soft delete (is_deleted back to 0, updated_at refreshed). */
  restoreTransaction(id: string, actorId: MemberId): Promise<void>;

  createRenewal(input: CreateRenewalInput): Promise<RecurringRenewal>;
  /** Edit preserving id/household_id/created_by/last_paid_at; refreshes updated_at. */
  updateRenewal(input: UpdateRenewalInput): Promise<RecurringRenewal>;
  markRenewalPaid(options: MarkRenewalPaidOptions): Promise<void>;
  softDeleteRenewal(id: string, actorId: MemberId): Promise<void>;
  restoreRenewal(id: string, actorId: MemberId): Promise<void>;

  createAttachment(input: CreateAttachmentInput): Promise<Attachment>;
  /** Edit/attach preserving id/household_id/created_by; refreshes updated_at. */
  updateAttachment(input: UpdateAttachmentInput): Promise<Attachment>;
  softDeleteAttachment(id: string, actorId: MemberId): Promise<void>;
  restoreAttachment(id: string, actorId: MemberId): Promise<void>;

  createBudget(input: CreateBudgetInput): Promise<CategoryBudget>;
  /** Edit preserving id/household_id/created_by; refreshes updated_at. */
  updateBudget(input: UpdateBudgetInput): Promise<CategoryBudget>;
  softDeleteBudget(id: string, actorId: MemberId): Promise<void>;
  restoreBudget(id: string, actorId: MemberId): Promise<void>;

  createTemplate(input: TemplateInput): Promise<RecurringTemplate>;
  updateTemplate(id: string, input: TemplateInput): Promise<RecurringTemplate>;
  softDeleteTemplate(id: string, actorId: MemberId): Promise<void>;
  restoreTemplate(id: string, actorId: MemberId): Promise<void>;
  /** Confirm a due draft: creates the entry and advances next_due_date. Never silent. */
  confirmTemplate(id: string, actorId: MemberId, todayIso: string): Promise<Transaction>;
  skipTemplate(id: string, actorId: MemberId, todayIso: string): Promise<void>;

  createGoal(input: GoalInput): Promise<SavingsGoal>;
  updateGoal(input: UpdateGoalInput): Promise<SavingsGoal>;
  softDeleteGoal(id: string, actorId: MemberId): Promise<void>;
  restoreGoal(id: string, actorId: MemberId): Promise<void>;
  addContribution(input: ContributionInput): Promise<GoalContribution>;
  softDeleteContribution(id: string, actorId: MemberId): Promise<void>;
  restoreContribution(id: string, actorId: MemberId): Promise<void>;
  createWealthItem(input: WealthInput): Promise<WealthItem>;
  updateWealthItem(id: string, input: WealthInput): Promise<WealthItem>;
  softDeleteWealthItem(id: string, actorId: MemberId): Promise<void>;
  restoreWealthItem(id: string, actorId: MemberId): Promise<void>;
  saveNetWorthSnapshot(input: SnapshotInput): Promise<NetWorthSnapshot>;
  softDeleteSnapshot(id: string, actorId: MemberId): Promise<void>;

  /**
   * Sample data is scoped to (and purged from) the active workspace.
   * Owner/admin only (#36 manage_sample_data).
   */
  loadSampleData(actorId: MemberId): Promise<void>;
  clearSampleData(actorId: MemberId): Promise<void>;

  /**
   * Record that a backup/CSV export was taken (#36): capability-checked
   * (export_backup; viewer refused) and appended to the audit log of the
   * active workspace. Call BEFORE writing the file so a refused export
   * never produces one. Detail is scope only — never record content.
   */
  recordExport(input: { actorId: MemberId; detail: string }): Promise<void>;

  /**
   * Import a backup. Single-workspace/legacy backups land in
   * targetWorkspaceId (default: active workspace); all-workspaces
   * backups restore every workspace as exported (#35).
   */
  importBackup(
    payload: BackupPayload,
    targetWorkspaceId: string | undefined,
    actorId: MemberId
  ): Promise<{ mergedCount: number }>;
}
