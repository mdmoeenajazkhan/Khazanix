import {
  DEFAULT_HOUSEHOLD_ID,
  type Account,
  type Attachment,
  type BackupPayload,
  type DatabaseSnapshot,
  type DevicePreferences,
  type MemberKey,
  type RecurringRenewal,
  type Transaction,
} from '../types/domain';
import {
  advanceRenewalDueDate,
  applyTransactionRestore,
  applyTransactionUpdate,
} from '../utils/finance';
import { normalizeThemePreference } from '../utils/themePreference';
import { generateId } from '../utils/id';
import { createSyncMetadata, mergeRecordsLww, nowIsoUtc } from '../utils/sync';
import type {
  CreateAccountInput,
  CreateAttachmentInput,
  CreateRenewalInput,
  CreateTransactionInput,
  KhazanixRepository,
  MarkRenewalPaidOptions,
  UpdateTransactionInput,
} from './repository';
import { BASE_IDS, buildBaseCatalog, buildSampleData, mergeBaseCategories } from './seedData';

const SNAPSHOT_STORAGE_KEY = 'khazanix.web.snapshot.v1';
const PREFS_STORAGE_KEY = 'khazanix.web.prefs.v1';

const DEFAULT_PREFS: DevicePreferences = {
  last_used_account_id: BASE_IDS.accBank,
  active_member_key: 'me',
  biometric_lock_enabled: false,
  has_initialized_seed: false,
  theme_preference: 'system',
};

function readStorage(key: string): string | null {
  try {
    return typeof globalThis.localStorage !== 'undefined'
      ? globalThis.localStorage.getItem(key)
      : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota errors in restricted web previews.
  }
}

/**
 * Lightweight localStorage-backed fallback for Expo Web / PWA preview
 * when SQLite WASM COOP/COEP headers are not configured.
 * Android and iOS always use SqliteKhazanixRepository (`expo-sqlite`).
 */
export class WebKhazanixRepository implements KhazanixRepository {
  private snapshot: DatabaseSnapshot | null = null;

  private ensureSnapshot(): DatabaseSnapshot {
    if (this.snapshot) return this.snapshot;

    const raw = readStorage(SNAPSHOT_STORAGE_KEY);
    if (raw) {
      try {
        this.snapshot = JSON.parse(raw) as DatabaseSnapshot;
        // Catalog additions reach existing installs, idempotently (UI-3).
        const merged = mergeBaseCategories(this.snapshot.categories);
        if (merged !== this.snapshot.categories) {
          this.snapshot.categories = merged;
          this.persist();
        }
        return this.snapshot;
      } catch {
        // Fall through to clean initialization
      }
    }

    const base = buildBaseCatalog();
    const sample = buildSampleData();
    this.snapshot = {
      ...base,
      ...sample,
    };
    this.persist();
    return this.snapshot;
  }

  private persist(): void {
    if (this.snapshot) {
      writeStorage(SNAPSHOT_STORAGE_KEY, JSON.stringify(this.snapshot));
    }
  }

  async initialize(): Promise<void> {
    this.ensureSnapshot();
    const prefs = await this.getPreferences();
    if (!prefs.has_initialized_seed) {
      await this.updatePreferences({ has_initialized_seed: true });
    }
  }

  async getSnapshot(): Promise<DatabaseSnapshot> {
    const snap = this.ensureSnapshot();
    return {
      households: [...snap.households],
      household_members: [...snap.household_members],
      accounts: [...snap.accounts].sort((a, b) => a.name.localeCompare(b.name)),
      categories: [...snap.categories].sort((a, b) =>
        a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind.localeCompare(b.kind)
      ),
      transactions: [...snap.transactions].sort((a, b) =>
        b.occurred_at.localeCompare(a.occurred_at) || b.updated_at.localeCompare(a.updated_at)
      ),
      recurring_renewals: [...snap.recurring_renewals].sort((a, b) =>
        a.next_due_date.localeCompare(b.next_due_date)
      ),
      attachments: [...snap.attachments].sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    };
  }

  async getPreferences(): Promise<DevicePreferences> {
    const raw = readStorage(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    try {
      const parsed = JSON.parse(raw) as Partial<DevicePreferences>;
      return { ...DEFAULT_PREFS, ...parsed, theme_preference: normalizeThemePreference(parsed.theme_preference) };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  async updatePreferences(patch: Partial<DevicePreferences>): Promise<DevicePreferences> {
    const next = { ...(await this.getPreferences()), ...patch };
    writeStorage(PREFS_STORAGE_KEY, JSON.stringify(next));
    return next;
  }

  async updateHousehold(patch: {
    name?: string;
    currency_code?: string;
    currency_symbol?: string;
  }): Promise<void> {
    const snap = this.ensureSnapshot();
    const target = snap.households.find((h) => h.id === DEFAULT_HOUSEHOLD_ID);
    if (!target) return;
    if (patch.name?.trim()) target.name = patch.name.trim();
    if (patch.currency_code) target.currency_code = patch.currency_code;
    if (patch.currency_symbol) target.currency_symbol = patch.currency_symbol;
    target.updated_at = nowIsoUtc();
    this.persist();
  }

  async updateMemberName(memberKey: MemberKey, displayName: string): Promise<void> {
    const snap = this.ensureSnapshot();
    const member = snap.household_members.find((m) => m.member_key === memberKey);
    if (!member || !displayName.trim()) return;
    member.display_name = displayName.trim();
    member.updated_at = nowIsoUtc();
    this.persist();
  }

  async createAccount(input: CreateAccountInput): Promise<Account> {
    const snap = this.ensureSnapshot();
    const record: Account = {
      ...createSyncMetadata({
        id: generateId(),
        created_by: input.created_by,
        visibility: input.visibility ?? 'shared',
      }),
      name: input.name.trim(),
      type: input.type,
      institution: input.institution?.trim() || null,
      opening_balance: input.opening_balance ?? 0,
      last4: input.last4?.trim() || null,
      is_sample: 0,
    };
    snap.accounts.push(record);
    this.persist();
    return record;
  }

  async createTransaction(input: CreateTransactionInput): Promise<Transaction> {
    const snap = this.ensureSnapshot();
    const record: Transaction = {
      ...createSyncMetadata({
        id: generateId(),
        created_by: input.created_by,
        visibility: input.visibility ?? 'shared',
      }),
      account_id: input.account_id,
      category_id: input.category_id,
      type: input.type,
      amount: Math.abs(input.amount),
      occurred_at: input.occurred_at,
      title: input.title.trim(),
      notes: input.notes?.trim() || null,
      trip_tag: input.trip_tag?.trim() || null,
      renewal_id: input.renewal_id ?? null,
      is_sample: 0,
    };
    snap.transactions.push(record);
    this.persist();
    await this.updatePreferences({ last_used_account_id: record.account_id });
    return record;
  }

  async updateTransaction(input: UpdateTransactionInput): Promise<Transaction> {
    const snap = this.ensureSnapshot();
    const index = snap.transactions.findIndex((t) => t.id === input.id);
    if (index < 0) throw new Error('Entry not found.');
    const existing = snap.transactions[index];
    const updated = applyTransactionUpdate(
      existing,
      {
        account_id: input.account_id,
        category_id: input.category_id,
        type: input.type,
        amount: input.amount,
        occurred_at: input.occurred_at,
        title: input.title,
        notes: input.notes ?? null,
        trip_tag: input.trip_tag ?? null,
        visibility: input.visibility ?? existing.visibility,
      },
      nowIsoUtc()
    );
    snap.transactions[index] = updated;
    this.persist();
    await this.updatePreferences({ last_used_account_id: updated.account_id });
    return updated;
  }

  async softDeleteTransaction(id: string): Promise<void> {
    const snap = this.ensureSnapshot();
    const target = snap.transactions.find((t) => t.id === id);
    if (!target) return;
    target.is_deleted = 1;
    target.updated_at = nowIsoUtc();
    this.persist();
  }

  async restoreTransaction(id: string): Promise<void> {
    const snap = this.ensureSnapshot();
    const index = snap.transactions.findIndex((t) => t.id === id);
    if (index < 0) return;
    snap.transactions[index] = applyTransactionRestore(snap.transactions[index], nowIsoUtc());
    this.persist();
  }

  async createRenewal(input: CreateRenewalInput): Promise<RecurringRenewal> {
    const snap = this.ensureSnapshot();
    const record: RecurringRenewal = {
      ...createSyncMetadata({
        id: generateId(),
        created_by: input.created_by,
        visibility: input.visibility ?? 'shared',
      }),
      title: input.title.trim(),
      category_id: input.category_id,
      account_id: input.account_id ?? null,
      amount: Math.abs(input.amount),
      frequency: input.frequency,
      next_due_date: input.next_due_date,
      auto_debit: input.auto_debit ? 1 : 0,
      provider: input.provider?.trim() || null,
      policy_number: input.policy_number?.trim() || null,
      notes: input.notes?.trim() || null,
      last_paid_at: null,
      is_sample: 0,
    };
    snap.recurring_renewals.push(record);
    this.persist();
    return record;
  }

  async markRenewalPaid(options: MarkRenewalPaidOptions): Promise<void> {
    const snap = this.ensureSnapshot();
    const renewal = snap.recurring_renewals.find((r) => r.id === options.renewalId);
    if (!renewal) throw new Error('Renewal not found.');

    const ts = nowIsoUtc();
    renewal.last_paid_at = options.paidDate;
    renewal.next_due_date = advanceRenewalDueDate(renewal.next_due_date, renewal.frequency);
    renewal.updated_at = ts;

    if (options.createTransaction) {
      snap.transactions.push({
        ...createSyncMetadata({
          id: generateId(),
          created_by: options.createdBy,
          visibility: renewal.visibility,
          updated_at: ts,
        }),
        account_id: options.accountId ?? renewal.account_id ?? BASE_IDS.accBank,
        category_id: renewal.category_id,
        type: 'expense',
        amount: renewal.amount,
        occurred_at: options.paidDate,
        title: `${renewal.title} (Renewal)`,
        notes: renewal.policy_number ? `Policy/Ref: ${renewal.policy_number}` : renewal.notes,
        trip_tag: null,
        renewal_id: renewal.id,
        is_sample: 0,
      });
    }
    this.persist();
  }

  async softDeleteRenewal(id: string): Promise<void> {
    const snap = this.ensureSnapshot();
    const target = snap.recurring_renewals.find((r) => r.id === id);
    if (!target) return;
    target.is_deleted = 1;
    target.updated_at = nowIsoUtc();
    this.persist();
  }

  async createAttachment(input: CreateAttachmentInput): Promise<Attachment> {
    const snap = this.ensureSnapshot();
    const record: Attachment = {
      ...createSyncMetadata({
        id: generateId(),
        created_by: input.created_by,
        visibility: input.visibility ?? 'shared',
      }),
      title: input.title.trim(),
      attachment_type: input.attachment_type,
      linked_entity_type: input.linked_entity_type ?? null,
      linked_entity_id: input.linked_entity_id ?? null,
      file_name: input.file_name?.trim() || null,
      mime_type: input.mime_type?.trim() || null,
      local_file_uri: input.local_file_uri ?? null,
      provider: input.provider?.trim() || null,
      policy_number: input.policy_number?.trim() || null,
      notes: input.notes?.trim() || null,
      is_sample: 0,
    };
    snap.attachments.push(record);
    this.persist();
    return record;
  }

  async softDeleteAttachment(id: string): Promise<void> {
    const snap = this.ensureSnapshot();
    const target = snap.attachments.find((a) => a.id === id);
    if (!target) return;
    target.is_deleted = 1;
    target.updated_at = nowIsoUtc();
    this.persist();
  }

  async loadSampleData(): Promise<void> {
    const snap = this.ensureSnapshot();
    const sample = buildSampleData();
    snap.recurring_renewals = mergeRecordsLww(snap.recurring_renewals, sample.recurring_renewals);
    snap.transactions = mergeRecordsLww(snap.transactions, sample.transactions);
    snap.attachments = mergeRecordsLww(snap.attachments, sample.attachments);
    this.persist();
  }

  async clearSampleData(): Promise<void> {
    const snap = this.ensureSnapshot();
    snap.attachments = snap.attachments.filter((a) => a.is_sample !== 1);
    snap.transactions = snap.transactions.filter((t) => t.is_sample !== 1);
    snap.recurring_renewals = snap.recurring_renewals.filter((r) => r.is_sample !== 1);
    this.persist();
  }

  async importBackup(payload: BackupPayload): Promise<{ mergedCount: number }> {
    const snap = this.ensureSnapshot();
    snap.households = mergeRecordsLww(snap.households, payload.tables.households);
    snap.household_members = mergeRecordsLww(snap.household_members, payload.tables.household_members);
    snap.accounts = mergeRecordsLww(snap.accounts, payload.tables.accounts);
    snap.categories = mergeRecordsLww(snap.categories, payload.tables.categories);
    snap.recurring_renewals = mergeRecordsLww(snap.recurring_renewals, payload.tables.recurring_renewals);
    snap.transactions = mergeRecordsLww(snap.transactions, payload.tables.transactions);
    snap.attachments = mergeRecordsLww(snap.attachments, payload.tables.attachments);
    this.persist();

    const mergedCount =
      payload.tables.households.length +
      payload.tables.household_members.length +
      payload.tables.accounts.length +
      payload.tables.categories.length +
      payload.tables.recurring_renewals.length +
      payload.tables.transactions.length +
      payload.tables.attachments.length;
    return { mergedCount };
  }
}
