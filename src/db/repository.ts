import type {
  Account,
  AccountType,
  Attachment,
  AttachmentType,
  BackupPayload,
  DatabaseSnapshot,
  DevicePreferences,
  LinkedEntityType,
  MemberKey,
  RecurringRenewal,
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
  created_by: MemberKey;
  visibility?: Visibility;
}

export interface UpdateTransactionInput {
  id: string;
  account_id: string;
  category_id: string;
  type: TransactionType;
  amount: number;
  occurred_at: string;
  title: string;
  notes?: string | null;
  trip_tag?: string | null;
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
  created_by: MemberKey;
  visibility?: Visibility;
}

export interface UpdateRenewalInput {
  id: string;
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
  created_by: MemberKey;
  visibility?: Visibility;
}

export interface UpdateAttachmentInput {
  id: string;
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
  visibility?: Visibility;
}

export interface CreateAccountInput {
  name: string;
  type: AccountType;
  institution?: string | null;
  opening_balance?: number;
  last4?: string | null;
  created_by: MemberKey;
  visibility?: Visibility;
}

export interface MarkRenewalPaidOptions {
  renewalId: string;
  paidDate: string;
  createTransaction: boolean;
  accountId?: string;
  createdBy: MemberKey;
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

  updateHousehold(patch: {
    name?: string;
    currency_code?: string;
    currency_symbol?: string;
  }): Promise<void>;
  updateMemberName(memberKey: MemberKey, displayName: string): Promise<void>;

  createAccount(input: CreateAccountInput): Promise<Account>;

  createTransaction(input: CreateTransactionInput): Promise<Transaction>;
  /** Edit preserving id/household_id/created_by; refreshes updated_at. */
  updateTransaction(input: UpdateTransactionInput): Promise<Transaction>;
  softDeleteTransaction(id: string): Promise<void>;
  /** Undo a soft delete (is_deleted back to 0, updated_at refreshed). */
  restoreTransaction(id: string): Promise<void>;

  createRenewal(input: CreateRenewalInput): Promise<RecurringRenewal>;
  /** Edit preserving id/household_id/created_by/last_paid_at; refreshes updated_at. */
  updateRenewal(input: UpdateRenewalInput): Promise<RecurringRenewal>;
  markRenewalPaid(options: MarkRenewalPaidOptions): Promise<void>;
  softDeleteRenewal(id: string): Promise<void>;
  restoreRenewal(id: string): Promise<void>;

  createAttachment(input: CreateAttachmentInput): Promise<Attachment>;
  /** Edit/attach preserving id/household_id/created_by; refreshes updated_at. */
  updateAttachment(input: UpdateAttachmentInput): Promise<Attachment>;
  softDeleteAttachment(id: string): Promise<void>;
  restoreAttachment(id: string): Promise<void>;

  loadSampleData(): Promise<void>;
  clearSampleData(): Promise<void>;

  importBackup(payload: BackupPayload): Promise<{ mergedCount: number }>;
}
