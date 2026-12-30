import {
  DEFAULT_HOUSEHOLD_ID,
  DEFAULT_OWNER_MEMBER_ID,
  type Account,
  type Attachment,
  type BackupPayload,
  type CategoryBudget,
  type DatabaseSnapshot,
  type DevicePreferences,
  type HouseholdMember,
  type MemberId,
  type MemberRole,
  type RecurringRenewal,
  type RecurringTemplate,
  type Transaction,
} from '../types/domain';
import {
  addMemberError,
  authorWriteError,
  migrateLegacyPreferences,
  migrateLegacySnapshot,
  nextMemberColor,
  ownerInvariantError,
  removeMemberError,
  updateMemberError,
} from '../utils/members';
import { applyBudgetRestore, applyBudgetUpdate, budgetWriteError } from '../utils/budgets';
import {
  advanceRenewalDueDate,
  applyAttachmentRestore,
  applyAttachmentUpdate,
  applyRenewalRestore,
  applyRenewalUpdate,
  applyTransactionRestore,
  applyTransactionUpdate,
} from '../utils/finance';
import {
  resolveOnboardingFlag,
  sampleAccountsToPurge,
  sampleAccountsToReflag,
} from '../utils/onboarding';
import { nextTemplateDue, normalizeTags, splitError } from '../utils/ledger';
import { normalizeThemePreference } from '../utils/themePreference';
import { generateId } from '../utils/id';
import { createSyncMetadata, mergeRecordsLww, nowIsoUtc } from '../utils/sync';
import type {
  CreateAccountInput,
  CreateAttachmentInput,
  CreateBudgetInput,
  CreateRenewalInput,
  CreateTransactionInput,
  KhazanixRepository,
  MarkRenewalPaidOptions,
  TemplateInput,
  UpdateAttachmentInput,
  UpdateBudgetInput,
  UpdateRenewalInput,
  UpdateTransactionInput,
} from './repository';
import {
  buildBaseCatalog,
  buildSampleData,
  buildSampleSecondMember,
  mergeBaseCategories,
} from './seedData';

const SNAPSHOT_STORAGE_KEY = 'khazanix.web.snapshot.v1';
const PREFS_STORAGE_KEY = 'khazanix.web.prefs.v1';

const DEFAULT_PREFS: DevicePreferences = {
  last_used_account_id: null,
  active_member_id: DEFAULT_OWNER_MEMBER_ID,
  biometric_lock_enabled: false,
  has_initialized_seed: false,
  has_completed_onboarding: false,
  theme_preference: 'system',
  category_rules: [],
  reminders_enabled: false,
  last_backup_at: null,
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
        // M1 migration: pre-M1 snapshots carry 'me'/'spouse' attribution
        // and partner roles; rewrite to member UUIDs (idempotent).
        const migrated = migrateLegacySnapshot(JSON.parse(raw) as DatabaseSnapshot);
        this.snapshot = migrated.snapshot;
        if (!Array.isArray(this.snapshot.category_budgets)) this.snapshot.category_budgets = [];
        if (!Array.isArray(this.snapshot.recurring_templates)) this.snapshot.recurring_templates = [];
        let migrationDirty = migrated.changed;
        // Catalog additions reach existing installs, idempotently (UI-3).
        const merged = mergeBaseCategories(this.snapshot.categories);
        let dirty = migrationDirty || merged !== this.snapshot.categories;
        this.snapshot.categories = merged;
        // UI-4 migration: reflag provably-sample seed accounts.
        for (const id of sampleAccountsToReflag(this.snapshot)) {
          const account = this.snapshot.accounts.find((a) => a.id === id);
          if (account) { account.is_sample = 1; dirty = true; }
        }
        if (dirty) this.persist();
        return this.snapshot;
      } catch {
        // Fall through to clean initialization
      }
    }

    // UI-4/D4: fresh install gets the base catalog only — sample data is
    // opt-in during onboarding, never silently pre-loaded.
    const base = buildBaseCatalog();
    this.snapshot = {
      ...base,
      transactions: [],
      recurring_renewals: [],
      attachments: [],
      category_budgets: [],
      recurring_templates: [],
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
    const snapshot = this.ensureSnapshot();
    const rawPrefs = readStorage(PREFS_STORAGE_KEY);
    let storedPrefs: Partial<DevicePreferences> | null = null;
    try {
      storedPrefs = rawPrefs
        ? migrateLegacyPreferences(JSON.parse(rawPrefs) as Record<string, unknown>)
        : null;
    } catch {
      storedPrefs = null;
    }
    const onboarded = resolveOnboardingFlag(storedPrefs, snapshot);
    if (!storedPrefs || storedPrefs.has_completed_onboarding !== onboarded || !storedPrefs.has_initialized_seed) {
      await this.updatePreferences({
        has_initialized_seed: true,
        has_completed_onboarding: onboarded,
      });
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
      category_budgets: [...(snap.category_budgets ?? [])].sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
      recurring_templates: [...(snap.recurring_templates ?? [])].sort((a, b) => a.next_due_date.localeCompare(b.next_due_date)),
    };
  }

  async getPreferences(): Promise<DevicePreferences> {
    const raw = readStorage(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    try {
      const parsed = migrateLegacyPreferences(JSON.parse(raw) as Record<string, unknown>);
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

  async addMember(input: {
    name: string;
    role: Exclude<MemberRole, 'owner'>;
    actorId: MemberId;
  }): Promise<HouseholdMember> {
    const snap = this.ensureSnapshot();
    const error = addMemberError(snap.household_members, input.actorId, input.name, input.role);
    if (error) throw new Error(error);
    const ts = nowIsoUtc();
    const member: HouseholdMember = {
      ...createSyncMetadata({ id: generateId(), created_by: input.actorId, updated_at: ts }),
      display_name: input.name.trim(),
      role: input.role,
      status: 'active',
      color: nextMemberColor(snap.household_members),
      joined_at: ts,
      auth_user_id: null,
    };
    snap.household_members.push(member);
    this.persist();
    return member;
  }

  async updateMember(input: {
    id: MemberId;
    actorId: MemberId;
    display_name?: string;
    role?: MemberRole;
  }): Promise<HouseholdMember> {
    const snap = this.ensureSnapshot();
    const error = updateMemberError(snap.household_members, input.actorId, input.id, input);
    if (error) throw new Error(error);
    const member = snap.household_members.find((m) => m.id === input.id);
    if (!member) throw new Error('Member not found.');
    if (input.display_name !== undefined) member.display_name = input.display_name.trim();
    if (input.role !== undefined) member.role = input.role;
    member.updated_at = nowIsoUtc();
    const invariant = ownerInvariantError(snap.household_members);
    if (invariant) throw new Error(invariant);
    this.persist();
    return member;
  }

  async removeMember(input: { id: MemberId; actorId: MemberId }): Promise<void> {
    const snap = this.ensureSnapshot();
    const error = removeMemberError(snap.household_members, input.actorId, input.id);
    if (error) throw new Error(error);
    const member = snap.household_members.find((m) => m.id === input.id);
    if (!member) throw new Error('Member not found.');
    // Soft-delete only: their entries stay attributed to them.
    member.is_deleted = 1;
    member.status = 'removed';
    member.updated_at = nowIsoUtc();
    this.persist();
    const prefs = await this.getPreferences();
    if (prefs.active_member_id === input.id) {
      const owner = snap.household_members.find(
        (m) => m.is_deleted === 0 && m.status === 'active' && m.role === 'owner'
      );
      if (owner) await this.updatePreferences({ active_member_id: owner.id });
    }
  }

  async updateMemberName(memberId: MemberId, displayName: string): Promise<void> {
    const snap = this.ensureSnapshot();
    const member = snap.household_members.find((m) => m.id === memberId);
    if (!member || !displayName.trim()) return;
    member.display_name = displayName.trim();
    member.updated_at = nowIsoUtc();
    this.persist();
  }

  /** Viewer/unknown-author write guard (repository-level, both impls). */
  private assertCanAuthor(authorId: MemberId): void {
    const error = authorWriteError(this.ensureSnapshot().household_members, authorId);
    if (error) throw new Error(error);
  }

  async createAccount(input: CreateAccountInput): Promise<Account> {
    this.assertCanAuthor(input.created_by);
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
    this.assertCanAuthor(input.created_by);
    const sErr = splitError(Math.abs(input.amount), input.split_lines ?? []);
    if (sErr) throw new Error(sErr);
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
      tags: normalizeTags(input.tags ?? []),
      split_lines: input.split_lines ?? [],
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
    this.assertCanAuthor(input.created_by);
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
      reminders_enabled: input.reminders_enabled === false ? 0 : 1,
      is_sample: 0,
    };
    snap.recurring_renewals.push(record);
    this.persist();
    return record;
  }

  async markRenewalPaid(options: MarkRenewalPaidOptions): Promise<void> {
    if (options.createTransaction) this.assertCanAuthor(options.createdBy);
    const snap = this.ensureSnapshot();
    const renewal = snap.recurring_renewals.find((r) => r.id === options.renewalId);
    if (!renewal) throw new Error('Renewal not found.');
    if (options.createTransaction && !options.accountId && !renewal.account_id) {
      throw new Error('Choose an account to record this payment from.');
    }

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
        account_id: options.accountId ?? renewal.account_id ?? '',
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

  async updateRenewal(input: UpdateRenewalInput): Promise<RecurringRenewal> {
    const snap = this.ensureSnapshot();
    const index = snap.recurring_renewals.findIndex((r) => r.id === input.id);
    if (index < 0) throw new Error('Renewal not found.');
    const existing = snap.recurring_renewals[index];
    const updated = applyRenewalUpdate(
      existing,
      {
        title: input.title,
        category_id: input.category_id,
        account_id: input.account_id ?? null,
        amount: input.amount,
        frequency: input.frequency,
        next_due_date: input.next_due_date,
        auto_debit: input.auto_debit ?? existing.auto_debit === 1,
        provider: input.provider ?? null,
        policy_number: input.policy_number ?? null,
        notes: input.notes ?? null,
        reminders_enabled: input.reminders_enabled ?? existing.reminders_enabled !== 0,
        visibility: input.visibility ?? existing.visibility,
      },
      nowIsoUtc()
    );
    snap.recurring_renewals[index] = updated;
    this.persist();
    return updated;
  }

  async restoreRenewal(id: string): Promise<void> {
    const snap = this.ensureSnapshot();
    const index = snap.recurring_renewals.findIndex((r) => r.id === id);
    if (index < 0) return;
    snap.recurring_renewals[index] = applyRenewalRestore(snap.recurring_renewals[index], nowIsoUtc());
    this.persist();
  }

  async createAttachment(input: CreateAttachmentInput): Promise<Attachment> {
    this.assertCanAuthor(input.created_by);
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
      expiry_date: input.expiry_date?.trim() || null,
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

  async updateAttachment(input: UpdateAttachmentInput): Promise<Attachment> {
    const snap = this.ensureSnapshot();
    const index = snap.attachments.findIndex((a) => a.id === input.id);
    if (index < 0) throw new Error('Vault item not found.');
    const existing = snap.attachments[index];
    const updated = applyAttachmentUpdate(
      existing,
      {
        title: input.title,
        attachment_type: input.attachment_type,
        linked_entity_type: input.linked_entity_type ?? null,
        linked_entity_id: input.linked_entity_id ?? null,
        file_name: input.file_name ?? null,
        mime_type: input.mime_type ?? null,
        local_file_uri: input.local_file_uri ?? null,
        provider: input.provider ?? null,
        policy_number: input.policy_number ?? null,
        notes: input.notes ?? null,
        expiry_date: input.expiry_date ?? existing.expiry_date ?? null,
        visibility: input.visibility ?? existing.visibility,
      },
      nowIsoUtc()
    );
    snap.attachments[index] = updated;
    this.persist();
    return updated;
  }

  async restoreAttachment(id: string): Promise<void> {
    const snap = this.ensureSnapshot();
    const index = snap.attachments.findIndex((a) => a.id === id);
    if (index < 0) return;
    snap.attachments[index] = applyAttachmentRestore(snap.attachments[index], nowIsoUtc());
    this.persist();
  }


  async createBudget(input: CreateBudgetInput): Promise<CategoryBudget> {
    const snap = this.ensureSnapshot();
    const error = budgetWriteError(snap.household_members, snap.category_budgets, snap.categories, {
      actorId: input.created_by,
      category_id: input.category_id,
      member_id: input.member_id,
      monthly_amount: input.monthly_amount,
    });
    if (error) throw new Error(error);
    const record: CategoryBudget = {
      ...createSyncMetadata({
        id: generateId(),
        created_by: input.created_by,
        visibility: input.member_id === null ? 'shared' : 'private',
      }),
      category_id: input.category_id,
      member_id: input.member_id,
      monthly_amount: Math.abs(input.monthly_amount),
      rollover: input.rollover ? 1 : 0,
      is_sample: 0,
    };
    snap.category_budgets.push(record);
    this.persist();
    return record;
  }

  async updateBudget(input: UpdateBudgetInput): Promise<CategoryBudget> {
    const snap = this.ensureSnapshot();
    const index = snap.category_budgets.findIndex((b) => b.id === input.id);
    if (index < 0) throw new Error('Budget not found.');
    const error = budgetWriteError(snap.household_members, snap.category_budgets, snap.categories, {
      actorId: input.actorId,
      category_id: input.category_id,
      member_id: input.member_id,
      monthly_amount: input.monthly_amount,
      editingId: input.id,
    });
    if (error) throw new Error(error);
    const existing = snap.category_budgets[index];
    const updated = applyBudgetUpdate(
      existing,
      {
        category_id: input.category_id,
        member_id: input.member_id,
        monthly_amount: input.monthly_amount,
        rollover: input.rollover ?? existing.rollover === 1,
      },
      nowIsoUtc()
    );
    snap.category_budgets[index] = updated;
    this.persist();
    return updated;
  }

  async softDeleteBudget(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId);
    const snap = this.ensureSnapshot();
    const target = snap.category_budgets.find((b) => b.id === id);
    if (!target) return;
    target.is_deleted = 1;
    target.updated_at = nowIsoUtc();
    this.persist();
  }

  async restoreBudget(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId);
    const snap = this.ensureSnapshot();
    const index = snap.category_budgets.findIndex((b) => b.id === id);
    if (index < 0) return;
    snap.category_budgets[index] = applyBudgetRestore(snap.category_budgets[index], nowIsoUtc());
    this.persist();
  }

  async createTemplate(input: TemplateInput): Promise<RecurringTemplate> {
    this.assertCanAuthor(input.created_by);
    const snap = this.ensureSnapshot();
    const record: RecurringTemplate = {
      ...createSyncMetadata({ id: generateId(), created_by: input.created_by, visibility: input.visibility ?? 'shared' }),
      account_id: input.account_id, category_id: input.category_id, type: input.type,
      amount: Math.abs(input.amount), title: input.title.trim(), notes: input.notes?.trim() || null,
      tags: normalizeTags(input.tags ?? []), frequency: input.frequency,
      next_due_date: input.next_due_date, last_confirmed_at: null, is_sample: 0,
    };
    snap.recurring_templates.push(record); this.persist(); return record;
  }
  async updateTemplate(id: string, input: TemplateInput): Promise<RecurringTemplate> {
    this.assertCanAuthor(input.created_by);
    const snap = this.ensureSnapshot();
    const i = snap.recurring_templates.findIndex((x) => x.id === id);
    if (i < 0) throw new Error('Template not found.');
    const updated: RecurringTemplate = { ...snap.recurring_templates[i],
      account_id: input.account_id, category_id: input.category_id, type: input.type,
      amount: Math.abs(input.amount), title: input.title.trim(), notes: input.notes?.trim() || null,
      tags: normalizeTags(input.tags ?? []), frequency: input.frequency, next_due_date: input.next_due_date,
      visibility: input.visibility ?? snap.recurring_templates[i].visibility, updated_at: nowIsoUtc() };
    snap.recurring_templates[i] = updated; this.persist(); return updated;
  }
  async softDeleteTemplate(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId);
    const t = this.ensureSnapshot().recurring_templates.find((x) => x.id === id);
    if (t) { t.is_deleted = 1; t.updated_at = nowIsoUtc(); this.persist(); }
  }
  async restoreTemplate(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId);
    const t = this.ensureSnapshot().recurring_templates.find((x) => x.id === id);
    if (t) { t.is_deleted = 0; t.updated_at = nowIsoUtc(); this.persist(); }
  }
  async confirmTemplate(id: string, actorId: MemberId, todayIso: string): Promise<Transaction> {
    this.assertCanAuthor(actorId);
    const snap = this.ensureSnapshot();
    const t = snap.recurring_templates.find((x) => x.id === id && x.is_deleted === 0);
    if (!t) throw new Error('Template not found.');
    const tx = await this.createTransaction({
      account_id: t.account_id, category_id: t.category_id, type: t.type, amount: t.amount,
      occurred_at: t.next_due_date, title: t.title, notes: t.notes, tags: t.tags,
      created_by: t.created_by, visibility: t.visibility,
    });
    t.last_confirmed_at = todayIso; t.next_due_date = nextTemplateDue(t, todayIso); t.updated_at = nowIsoUtc();
    this.persist(); return tx;
  }
  async skipTemplate(id: string, actorId: MemberId, todayIso: string): Promise<void> {
    this.assertCanAuthor(actorId);
    const t = this.ensureSnapshot().recurring_templates.find((x) => x.id === id && x.is_deleted === 0);
    if (!t) throw new Error('Template not found.');
    t.next_due_date = nextTemplateDue(t, todayIso); t.updated_at = nowIsoUtc(); this.persist();
  }

  async loadSampleData(): Promise<void> {
    const snap = this.ensureSnapshot();
    // Demo entries need a second member: reuse an existing non-owner, or
    // add the stable sample member (renameable/removable like any member).
    let second = snap.household_members.find(
      (m) => m.is_deleted === 0 && m.status === 'active' && m.role !== 'owner'
    );
    if (!second) {
      second = buildSampleSecondMember();
      const known = snap.household_members.find((m) => m.id === second!.id);
      if (known) {
        known.is_deleted = 0;
        known.status = 'active';
        second = known;
      } else {
        snap.household_members.push(second);
      }
    }
    const sample = buildSampleData(new Date(), second.id);
    // Sample accounts: add missing only, never overwrite a user's account.
    const knownAccounts = new Set(snap.accounts.map((a) => a.id));
    snap.accounts = [...snap.accounts, ...sample.accounts.filter((a) => !knownAccounts.has(a.id))];
    for (const id of sampleAccountsToReflag(snap)) {
      const account = snap.accounts.find((a) => a.id === id);
      if (account) account.is_sample = 1;
    }
    snap.recurring_renewals = mergeRecordsLww(snap.recurring_renewals, sample.recurring_renewals);
    snap.transactions = mergeRecordsLww(snap.transactions, sample.transactions);
    snap.attachments = mergeRecordsLww(snap.attachments, sample.attachments);
    snap.category_budgets = mergeRecordsLww(snap.category_budgets, sample.category_budgets);
    snap.recurring_templates = mergeRecordsLww(snap.recurring_templates, sample.recurring_templates ?? []);
    this.persist();
  }

  async clearSampleData(): Promise<void> {
    const snap = this.ensureSnapshot();
    snap.category_budgets = snap.category_budgets.filter((b) => b.is_sample !== 1);
    snap.recurring_templates = snap.recurring_templates.filter((x) => x.is_sample !== 1);
    snap.attachments = snap.attachments.filter((a) => a.is_sample !== 1);
    snap.transactions = snap.transactions.filter((t) => t.is_sample !== 1);
    snap.recurring_renewals = snap.recurring_renewals.filter((r) => r.is_sample !== 1);
    const purge = new Set(sampleAccountsToPurge(snap));
    snap.accounts = snap.accounts.filter((a) => !purge.has(a.id));
    this.persist();
  }

  async importBackup(payload: BackupPayload): Promise<{ mergedCount: number }> {
    const snap = this.ensureSnapshot();
    payload = { ...payload, tables: migrateLegacySnapshot(payload.tables).snapshot };
    const mergedMembers = mergeRecordsLww(snap.household_members, payload.tables.household_members);
    const invariant = ownerInvariantError(mergedMembers);
    if (invariant) throw new Error(`Backup import would break the household: ${invariant}`);
    snap.households = mergeRecordsLww(snap.households, payload.tables.households);
    snap.household_members = mergedMembers;
    snap.accounts = mergeRecordsLww(snap.accounts, payload.tables.accounts);
    snap.categories = mergeRecordsLww(snap.categories, payload.tables.categories);
    snap.recurring_renewals = mergeRecordsLww(snap.recurring_renewals, payload.tables.recurring_renewals);
    snap.transactions = mergeRecordsLww(snap.transactions, payload.tables.transactions);
    snap.attachments = mergeRecordsLww(snap.attachments, payload.tables.attachments);
    snap.category_budgets = mergeRecordsLww(snap.category_budgets, payload.tables.category_budgets ?? []);
    snap.recurring_templates = mergeRecordsLww(snap.recurring_templates, payload.tables.recurring_templates ?? []);
    this.persist();

    const mergedCount =
      payload.tables.households.length +
      payload.tables.household_members.length +
      payload.tables.accounts.length +
      payload.tables.categories.length +
      payload.tables.recurring_renewals.length +
      payload.tables.transactions.length +
      payload.tables.attachments.length +
      (payload.tables.category_budgets?.length ?? 0) +
      (payload.tables.recurring_templates?.length ?? 0);
    return { mergedCount };
  }
}
