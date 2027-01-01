import {
  DEFAULT_HOUSEHOLD_ID,
  DEFAULT_OWNER_MEMBER_ID,
  type Account,
  type Attachment,
  type AuditAction,
  type AuditTargetType,
  type BackupPayload,
  type CategoryBudget,
  type DatabaseSnapshot,
  type GoalContribution,
  type NetWorthSnapshot,
  type SavingsGoal,
  type WealthItem,
  type DevicePreferences,
  type Household,
  type HouseholdMember,
  type MemberId,
  type WorkspaceType,
  type MemberRole,
  type RecurringRenewal,
  type RecurringTemplate,
  type Transaction,
} from '../types/domain';
import {
  addMemberError,
  applyOwnershipTransfer,
  authorWriteError,
  memberLifecycleError,
  migrateLegacyPreferences,
  migrateLegacySnapshot,
  nextMemberColor,
  ownerInvariantError,
  removeMemberError,
  transferOwnershipError,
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
  todayIsoDate,
} from '../utils/finance';
import {
  resolveOnboardingFlag,
  sampleAccountsToPurge,
  sampleAccountsToReflag,
} from '../utils/onboarding';
import { nextTemplateDue, normalizeTags, splitError } from '../utils/ledger';
import { goalWriteError, scopedWriteError, wealthWriteError } from '../utils/goals';
import {
  actorCapabilityError,
  rowWriteError,
  scopedRecordWriteError,
  type CapabilityAction,
} from '../utils/capabilities';
import { buildAuditEntry, mergeAuditLog } from '../utils/audit';
import { normalizeThemePreference } from '../utils/themePreference';
import {
  archiveWorkspaceError,
  archivedWorkspaceWriteError,
  canManageWorkspace,
  createWorkspaceError,
  normalizeSnapshotWorkspaces,
  normalizeWorkspaceRow,
  prefsAfterWorkspaceSwitch,
  prepareBackupImportTables,
  renameWorkspaceError,
  resolveActiveWorkspaceId,
  restoreWorkspaceError,
  visibleWorkspaces,
  WORKSPACE_ICONS,
} from '../utils/workspaces';
import { generateId } from '../utils/id';
import { createSyncMetadata, mergeRecordsLww, nowIsoUtc } from '../utils/sync';
import type {
  CreateAccountInput,
  CreateAttachmentInput,
  CreateBudgetInput,
  CreateRenewalInput,
  CreateTransactionInput,
  KhazanixRepository,
  ContributionInput,
  GoalInput,
  MarkRenewalPaidOptions,
  SnapshotInput,
  TemplateInput,
  UpdateGoalInput,
  WealthInput,
  UpdateAttachmentInput,
  UpdateBudgetInput,
  UpdateRenewalInput,
  UpdateTransactionInput,
} from './repository';
import {
  buildBaseCatalog,
  buildSampleData,
  buildSampleSecondMember,
  buildWorkspaceCategories,
  mergeBaseCategories,
} from './seedData';

const SNAPSHOT_STORAGE_KEY = 'khazanix.web.snapshot.v1';
const PREFS_STORAGE_KEY = 'khazanix.web.prefs.v1';

const DEFAULT_PREFS: DevicePreferences = {
  last_used_account_id: null,
  active_member_id: DEFAULT_OWNER_MEMBER_ID,
  active_workspace_id: DEFAULT_HOUSEHOLD_ID,
  active_member_by_workspace: {},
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
        // #35: single household -> first workspace, lossless (defaults only).
        const wsNormalized = normalizeSnapshotWorkspaces(migrated.snapshot);
        this.snapshot = wsNormalized.snapshot;
        if (!Array.isArray(this.snapshot.category_budgets)) this.snapshot.category_budgets = [];
        if (!Array.isArray(this.snapshot.recurring_templates)) this.snapshot.recurring_templates = [];
        if (!Array.isArray(this.snapshot.savings_goals)) this.snapshot.savings_goals = [];
        if (!Array.isArray(this.snapshot.goal_contributions)) this.snapshot.goal_contributions = [];
        if (!Array.isArray(this.snapshot.wealth_items)) this.snapshot.wealth_items = [];
        if (!Array.isArray(this.snapshot.net_worth_snapshots)) this.snapshot.net_worth_snapshots = [];
        if (!Array.isArray(this.snapshot.audit_log)) this.snapshot.audit_log = [];
        let migrationDirty = migrated.changed || wsNormalized.changed;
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
      savings_goals: [],
      goal_contributions: [],
      wealth_items: [],
      net_worth_snapshots: [],
      audit_log: [],
    };
    this.persist();
    return this.snapshot;
  }

  /** Append one audit row (#36). No update/delete path exists by design. */
  private appendAudit(input: {
    workspaceId: string;
    actorId: MemberId;
    action: AuditAction;
    targetType: AuditTargetType;
    targetId?: string | null;
    detail?: string | null;
  }): void {
    const snap = this.ensureSnapshot();
    if (!Array.isArray(snap.audit_log)) snap.audit_log = [];
    snap.audit_log.push(
      buildAuditEntry({ id: generateId(), at: nowIsoUtc(), ...input })
    );
  }

  /** Capability guard (#36) for the actor in a workspace. */
  private assertCapability(
    actorId: MemberId,
    action: CapabilityAction,
    workspaceId?: string
  ): void {
    const error = actorCapabilityError(
      this.ensureSnapshot().household_members,
      actorId,
      action,
      workspaceId
    );
    if (error) throw new Error(error);
  }

  /** Row edit/delete guard (#36): private = creator only, any role. */
  private assertRowCapability(
    actorId: MemberId,
    row: { created_by: MemberId; household_id: string; visibility: 'shared' | 'private' },
    verb: 'edit' | 'delete'
  ): void {
    const error = rowWriteError(
      this.ensureSnapshot().household_members,
      actorId,
      row,
      verb
    );
    if (error) throw new Error(error);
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
      savings_goals: [...(snap.savings_goals ?? [])],
      goal_contributions: [...(snap.goal_contributions ?? [])],
      wealth_items: [...(snap.wealth_items ?? [])],
      net_worth_snapshots: [...(snap.net_worth_snapshots ?? [])],
      audit_log: [...(snap.audit_log ?? [])],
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

  private readPrefsSync(): DevicePreferences {
    const raw = readStorage(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    try {
      const parsed = migrateLegacyPreferences(JSON.parse(raw) as Record<string, unknown>);
      return { ...DEFAULT_PREFS, ...parsed };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  /** Active workspace row (persisted choice, safe fallback). */
  private activeWorkspace(): Household | null {
    const snap = this.ensureSnapshot();
    const id = resolveActiveWorkspaceId(snap.households, this.readPrefsSync().active_workspace_id);
    const found = snap.households.find((h) => h.id === id);
    return found ? normalizeWorkspaceRow(found) : null;
  }

  private workspaceById(id: string): Household | null {
    const found = this.ensureSnapshot().households.find((h) => h.id === id && h.is_deleted === 0);
    return found ? normalizeWorkspaceRow(found) : null;
  }

  async updateHousehold(patch: {
    name?: string;
    currency_code?: string;
    currency_symbol?: string;
    actorId: MemberId;
  }): Promise<void> {
    const snap = this.ensureSnapshot();
    const target = this.activeWorkspace();
    if (!target) return;
    const row = snap.households.find((h) => h.id === target.id);
    if (!row) return;
    const actor = snap.household_members.find(
      (m) => m.id === patch.actorId && m.household_id === target.id && m.is_deleted === 0
    );
    const error =
      archivedWorkspaceWriteError(target) ??
      (canManageWorkspace(actor?.role)
        ? null
        : 'Only the owner or an admin of this workspace can change it.');
    if (error) throw new Error(error);
    if (patch.name?.trim()) row.name = patch.name.trim();
    if (patch.currency_code) row.currency_code = patch.currency_code;
    if (patch.currency_symbol) row.currency_symbol = patch.currency_symbol;
    row.updated_at = nowIsoUtc();
    this.persist();
  }

  async createWorkspace(input: {
    name: string;
    type: WorkspaceType;
    icon?: string;
    actorId: MemberId;
  }): Promise<Household> {
    const snap = this.ensureSnapshot();
    const actor = snap.household_members.find(
      (m) => m.id === input.actorId && m.is_deleted === 0 && m.status === 'active'
    );
    const actorWorkspace = actor ? this.workspaceById(actor.household_id) : null;
    const error = createWorkspaceError({
      name: input.name,
      type: input.type,
      actorRole: actor?.role,
      actorWorkspaceArchived: actorWorkspace?.status === 'archived',
    });
    if (error || !actor || !actorWorkspace) throw new Error(error ?? 'Member not found.');
    const ts = nowIsoUtc();
    const workspaceId = generateId();
    const ownerId = generateId();
    const workspace: Household = {
      ...createSyncMetadata({
        id: workspaceId,
        household_id: workspaceId,
        created_by: ownerId,
        updated_at: ts,
      }),
      name: input.name.trim(),
      currency_code: actorWorkspace.currency_code,
      currency_symbol: actorWorkspace.currency_symbol,
      workspace_type: input.type,
      icon: input.icon?.trim() || WORKSPACE_ICONS[input.type],
      status: 'active',
      archived_at: null,
    };
    // Same person, new membership: owner here, whatever role they hold
    // in the workspace they came from stays untouched there.
    const owner: HouseholdMember = {
      ...createSyncMetadata({
        id: ownerId,
        household_id: workspaceId,
        created_by: ownerId,
        updated_at: ts,
      }),
      display_name: actor.display_name,
      member_label: '',
      person_id: actor.person_id || actor.id,
      is_placeholder: 0,
      role: 'owner',
      status: 'active',
      color: actor.color,
      joined_at: ts,
      auth_user_id: actor.auth_user_id,
      submits_to_member_id: null,
    };
    snap.households.push(workspace);
    snap.household_members.push(owner);
    this.appendAudit({
      workspaceId, actorId: ownerId, action: 'workspace_created',
      targetType: 'workspace', targetId: workspaceId,
    });
    snap.categories.push(
      ...buildWorkspaceCategories(input.type, workspaceId, ownerId, ts)
    );
    this.persist();
    await this.switchWorkspace(workspaceId);
    return workspace;
  }

  async renameWorkspace(input: {
    id: string;
    name: string;
    icon?: string;
    actorId: MemberId;
  }): Promise<Household> {
    const snap = this.ensureSnapshot();
    const target = this.workspaceById(input.id);
    if (!target) throw new Error('Workspace not found.');
    const actor = snap.household_members.find(
      (m) => m.id === input.actorId && m.household_id === input.id && m.is_deleted === 0
    );
    const error = renameWorkspaceError({
      name: input.name,
      actorRole: actor?.role,
      archived: target.status === 'archived',
    });
    if (error) throw new Error(error);
    const row = snap.households.find((h) => h.id === input.id)!;
    row.name = input.name.trim();
    if (input.icon?.trim()) row.icon = input.icon.trim();
    row.updated_at = nowIsoUtc();
    this.persist();
    return normalizeWorkspaceRow(row);
  }

  async archiveWorkspace(input: { id: string; actorId: MemberId }): Promise<void> {
    const snap = this.ensureSnapshot();
    const actor = snap.household_members.find(
      (m) => m.id === input.actorId && m.household_id === input.id && m.is_deleted === 0
    );
    const error = archiveWorkspaceError({
      households: snap.households,
      workspaceId: input.id,
      actorRole: actor?.role,
    });
    if (error) throw new Error(error);
    const row = snap.households.find((h) => h.id === input.id)!;
    row.status = 'archived';
    row.archived_at = nowIsoUtc();
    row.updated_at = row.archived_at;
    this.appendAudit({
      workspaceId: input.id, actorId: input.actorId,
      action: 'workspace_archived', targetType: 'workspace', targetId: input.id,
    });
    this.persist();
    // Never leave the app sitting in a read-only workspace after archiving it.
    if (this.readPrefsSync().active_workspace_id === input.id) {
      const next = visibleWorkspaces(snap.households).find((h) => h.status === 'active');
      if (next) await this.switchWorkspace(next.id);
    }
  }

  async restoreWorkspace(input: { id: string; actorId: MemberId }): Promise<void> {
    const snap = this.ensureSnapshot();
    const actor = snap.household_members.find(
      (m) => m.id === input.actorId && m.household_id === input.id && m.is_deleted === 0
    );
    const error = restoreWorkspaceError({
      households: snap.households,
      workspaceId: input.id,
      actorRole: actor?.role,
    });
    if (error) throw new Error(error);
    const row = snap.households.find((h) => h.id === input.id)!;
    row.status = 'active';
    row.archived_at = null;
    row.updated_at = nowIsoUtc();
    this.appendAudit({
      workspaceId: input.id, actorId: input.actorId,
      action: 'workspace_restored', targetType: 'workspace', targetId: input.id,
    });
    this.persist();
  }

  async switchWorkspace(id: string): Promise<DevicePreferences> {
    const snap = this.ensureSnapshot();
    if (!this.workspaceById(id)) throw new Error('Workspace not found.');
    const next = prefsAfterWorkspaceSwitch(
      await this.getPreferences(),
      id,
      snap.household_members
    );
    return this.updatePreferences(next);
  }

  async addMember(input: {
    name: string;
    role: Exclude<MemberRole, 'owner'>;
    actorId: MemberId;
    member_label?: string;
    is_placeholder?: 0 | 1;
    submits_to_member_id?: MemberId | null;
  }): Promise<HouseholdMember> {
    const snap = this.ensureSnapshot();
    const actor = snap.household_members.find((m) => m.id === input.actorId);
    const archived = actor ? archivedWorkspaceWriteError(this.workspaceById(actor.household_id)) : null;
    if (archived) throw new Error(archived);
    const memberId = generateId();
    const error = addMemberError(
      snap.household_members, input.actorId, input.name, input.role,
      input.member_label ?? '', input.submits_to_member_id ?? null, memberId
    );
    if (error || !actor) throw new Error(error ?? 'Member not found.');
    const ts = nowIsoUtc();
    const member: HouseholdMember = {
      ...createSyncMetadata({
        id: memberId,
        household_id: actor.household_id,
        created_by: input.actorId,
        updated_at: ts,
      }),
      display_name: input.name.trim(),
      member_label: input.member_label?.trim() ?? '',
      person_id: memberId,
      is_placeholder: input.is_placeholder ?? 1,
      role: input.role,
      status: 'active',
      color: nextMemberColor(snap.household_members.filter((m) => m.household_id === actor.household_id)),
      joined_at: ts,
      auth_user_id: null,
      submits_to_member_id: input.submits_to_member_id ?? null,
    };
    snap.household_members.push(member);
    this.appendAudit({
      workspaceId: actor.household_id, actorId: input.actorId,
      action: 'member_added', targetType: 'member', targetId: member.id,
      detail: member.role,
    });
    this.persist();
    return member;
  }

  async updateMember(input: {
    id: MemberId;
    actorId: MemberId;
    display_name?: string;
    role?: MemberRole;
    member_label?: string;
    is_placeholder?: 0 | 1;
    submits_to_member_id?: MemberId | null;
  }): Promise<HouseholdMember> {
    const snap = this.ensureSnapshot();
    const actorRow = snap.household_members.find((m) => m.id === input.actorId);
    const archived = actorRow
      ? archivedWorkspaceWriteError(this.workspaceById(actorRow.household_id))
      : null;
    if (archived) throw new Error(archived);
    const error = updateMemberError(snap.household_members, input.actorId, input.id, input);
    if (error) throw new Error(error);
    const member = snap.household_members.find((m) => m.id === input.id);
    if (!member) throw new Error('Member not found.');
    const previousRole = member.role;
    const previousApprover = member.submits_to_member_id ?? null;
    if (input.display_name !== undefined) member.display_name = input.display_name.trim();
    if (input.role !== undefined) member.role = input.role;
    if (input.member_label !== undefined) member.member_label = input.member_label.trim();
    if (input.is_placeholder !== undefined) {
      member.is_placeholder = member.role === 'owner' ? 0 : input.is_placeholder;
    }
    if (input.submits_to_member_id !== undefined) {
      member.submits_to_member_id = input.submits_to_member_id;
    }
    member.updated_at = nowIsoUtc();
    const invariant = ownerInvariantError(snap.household_members, member.household_id);
    if (invariant) throw new Error(invariant);
    if (member.role !== previousRole) {
      this.appendAudit({
        workspaceId: member.household_id, actorId: input.actorId,
        action: 'member_role_changed', targetType: 'member', targetId: member.id,
        detail: `${previousRole} to ${member.role}`,
      });
    }
    if ((member.submits_to_member_id ?? null) !== previousApprover) {
      this.appendAudit({
        workspaceId: member.household_id, actorId: input.actorId,
        action: 'member_approver_changed', targetType: 'member',
        targetId: member.id, detail: member.submits_to_member_id,
      });
    }
    this.persist();
    return member;
  }

  async removeMember(input: { id: MemberId; actorId: MemberId }): Promise<void> {
    const snap = this.ensureSnapshot();
    const actorRow = snap.household_members.find((m) => m.id === input.actorId);
    const archived = actorRow
      ? archivedWorkspaceWriteError(this.workspaceById(actorRow.household_id))
      : null;
    if (archived) throw new Error(archived);
    const error = removeMemberError(snap.household_members, input.actorId, input.id);
    if (error) throw new Error(error);
    const member = snap.household_members.find((m) => m.id === input.id);
    if (!member) throw new Error('Member not found.');
    // Soft-delete only: their entries stay attributed to them.
    member.is_deleted = 1;
    member.status = 'removed';
    member.updated_at = nowIsoUtc();
    member.status_changed_at = member.updated_at;
    // Nobody can submit to a removed member (#36 pointer integrity).
    for (const other of snap.household_members) {
      if (other.submits_to_member_id === member.id) {
        other.submits_to_member_id = null;
        other.updated_at = member.updated_at;
      }
    }
    this.appendAudit({
      workspaceId: member.household_id, actorId: input.actorId,
      action: 'member_removed', targetType: 'member', targetId: member.id,
    });
    this.persist();
    const prefs = await this.getPreferences();
    if (prefs.active_member_id === input.id) {
      const owner = snap.household_members.find(
        (m) =>
          m.is_deleted === 0 && m.status === 'active' && m.role === 'owner' &&
          m.household_id === member.household_id
      );
      if (owner) await this.updatePreferences({ active_member_id: owner.id });
    }
  }


  /** Shared #40 transition: status + soft-delete flag + approver cleanup. */
  private async applyMemberStatus(
    input: { id: MemberId; actorId: MemberId },
    status: 'inactive' | 'active' | 'left',
    action: 'member_deactivated' | 'member_reactivated' | 'member_left'
  ): Promise<void> {
    const snap = this.ensureSnapshot();
    const member = snap.household_members.find((m) => m.id === input.id);
    if (!member) throw new Error('Member not found.');
    const ts = nowIsoUtc();
    member.status = status;
    member.is_deleted = status === 'left' ? 1 : 0;
    member.status_changed_at = ts;
    member.updated_at = ts;
    if (status !== 'active') {
      for (const other of snap.household_members) {
        if (other.submits_to_member_id === member.id) {
          other.submits_to_member_id = null;
          other.updated_at = ts;
        }
      }
    }
    this.appendAudit({
      workspaceId: member.household_id, actorId: input.actorId,
      action, targetType: 'member', targetId: member.id,
    });
    this.persist();
    const prefs = await this.getPreferences();
    if (status !== 'active' && prefs.active_member_id === input.id) {
      const owner = snap.household_members.find(
        (m) => m.is_deleted === 0 && m.status === 'active' && m.role === 'owner' &&
          m.household_id === member.household_id
      );
      if (owner) await this.updatePreferences({ active_member_id: owner.id });
    }
  }

  async deactivateMember(input: { id: MemberId; actorId: MemberId }): Promise<void> {
    const snap = this.ensureSnapshot();
    const actorRow = snap.household_members.find((m) => m.id === input.actorId);
    const archived = actorRow ? archivedWorkspaceWriteError(this.workspaceById(actorRow.household_id)) : null;
    if (archived) throw new Error(archived);
    const error = memberLifecycleError(snap.household_members, input.actorId, input.id, 'deactivate');
    if (error) throw new Error(error);
    await this.applyMemberStatus(input, 'inactive', 'member_deactivated');
  }

  async reactivateMember(input: { id: MemberId; actorId: MemberId }): Promise<void> {
    const snap = this.ensureSnapshot();
    const actorRow = snap.household_members.find((m) => m.id === input.actorId);
    const archived = actorRow ? archivedWorkspaceWriteError(this.workspaceById(actorRow.household_id)) : null;
    if (archived) throw new Error(archived);
    const error = memberLifecycleError(snap.household_members, input.actorId, input.id, 'reactivate');
    if (error) throw new Error(error);
    await this.applyMemberStatus(input, 'active', 'member_reactivated');
  }

  async leaveWorkspace(input: { id: MemberId; actorId: MemberId }): Promise<void> {
    const snap = this.ensureSnapshot();
    const target = snap.household_members.find((m) => m.id === input.id);
    const archived = target ? archivedWorkspaceWriteError(this.workspaceById(target.household_id)) : null;
    if (archived) throw new Error(archived);
    const error = memberLifecycleError(snap.household_members, input.actorId, input.id, 'leave');
    if (error) throw new Error(error);
    await this.applyMemberStatus(input, 'left', 'member_left');
  }

  async transferOwnership(input: { newOwnerId: MemberId; actorId: MemberId }): Promise<void> {
    const snap = this.ensureSnapshot();
    const actorRow = snap.household_members.find((m) => m.id === input.actorId);
    const archived = actorRow ? archivedWorkspaceWriteError(this.workspaceById(actorRow.household_id)) : null;
    if (archived) throw new Error(archived);
    const error = transferOwnershipError(snap.household_members, input.actorId, input.newOwnerId);
    if (error || !actorRow) throw new Error(error ?? 'Member not found.');
    const next = applyOwnershipTransfer(
      snap.household_members, input.actorId, input.newOwnerId, nowIsoUtc()
    );
    const invariant = ownerInvariantError(next, actorRow.household_id);
    if (invariant) throw new Error(invariant);
    snap.household_members = next;
    this.appendAudit({
      workspaceId: actorRow.household_id, actorId: input.actorId,
      action: 'ownership_transferred', targetType: 'member', targetId: input.newOwnerId,
    });
    this.persist();
  }

  async updateMemberName(memberId: MemberId, displayName: string, actorId: MemberId): Promise<void> {
    const snap = this.ensureSnapshot();
    const member = snap.household_members.find((m) => m.id === memberId);
    if (!member || !displayName.trim()) return;
    // Self-rename (onboarding) or owner/admin managing members (#36).
    if (actorId !== memberId) {
      const error = actorCapabilityError(snap.household_members, actorId, 'manage_members', member.household_id);
      if (error) throw new Error(error);
    }
    if (archivedWorkspaceWriteError(this.workspaceById(member.household_id))) return;
    member.display_name = displayName.trim();
    member.updated_at = nowIsoUtc();
    this.persist();
  }

  /**
   * Viewer/unknown-author + workspace write guard (both impls): the
   * author must be a writable member OF THE ACTIVE workspace, and the
   * active workspace must not be archived. Returns the workspace id new
   * rows belong to.
   */
  private assertCanAuthor(
    authorId: MemberId,
    actorId?: MemberId,
    action: CapabilityAction = 'add_entry'
  ): string {
    const snap = this.ensureSnapshot();
    const workspace = this.activeWorkspace();
    if (!workspace) throw new Error('No workspace is open.');
    const archived = archivedWorkspaceWriteError(workspace);
    if (archived) throw new Error(archived);
    // #36: the member holding the device must hold the capability, even
    // when the entry is attributed to someone else (placeholder/spouse).
    this.assertCapability(actorId ?? authorId, action, workspace.id);
    const author = snap.household_members.find((m) => m.id === authorId);
    if (author && author.household_id !== workspace.id) {
      throw new Error('That member is not in this workspace. Switch workspace first.');
    }
    const error = authorWriteError(
      snap.household_members.filter((m) => m.household_id === workspace.id),
      authorId
    );
    if (error) throw new Error(error);
    return workspace.id;
  }

  /** Existing-row guard: row must belong to the active, non-archived workspace. */
  private assertRowWritable<T extends { household_id: string }>(row: T | undefined): T {
    if (!row) throw new Error('Record not found.');
    const workspace = this.activeWorkspace();
    if (!workspace || row.household_id !== workspace.id) {
      throw new Error('That record is in another workspace. Switch workspace first.');
    }
    const archived = archivedWorkspaceWriteError(workspace);
    if (archived) throw new Error(archived);
    return row;
  }

  /** Referenced rows (account/category/…) must live in the same workspace. */
  private assertRefsInWorkspace(
    workspaceId: string,
    refs: { table: keyof DatabaseSnapshot; id: string | null | undefined; label: string }[]
  ): void {
    const snap = this.ensureSnapshot();
    for (const ref of refs) {
      if (!ref.id) continue;
      const row = (snap[ref.table] as { id: string; household_id: string }[]).find(
        (r) => r.id === ref.id
      );
      if (!row || row.household_id !== workspaceId) {
        throw new Error(`That ${ref.label} is not in this workspace.`);
      }
    }
  }

  async createAccount(input: CreateAccountInput): Promise<Account> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId);
    const snap = this.ensureSnapshot();
    const record: Account = {
      ...createSyncMetadata({
        id: generateId(),
        household_id: workspaceId,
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
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId);
    const sErr = splitError(Math.abs(input.amount), input.split_lines ?? []);
    if (sErr) throw new Error(sErr);
    this.assertRefsInWorkspace(workspaceId, [
      { table: 'accounts', id: input.account_id, label: 'account' },
      { table: 'categories', id: input.category_id, label: 'category' },
      { table: 'recurring_renewals', id: input.renewal_id, label: 'renewal' },
      ...(input.split_lines ?? []).map((line) => ({
        table: 'categories' as const, id: line.category_id, label: 'category',
      })),
    ]);
    const snap = this.ensureSnapshot();
    const record: Transaction = {
      ...createSyncMetadata({
        id: generateId(),
        household_id: workspaceId,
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
    const existing = this.assertRowWritable(snap.transactions[index]);
    this.assertRowCapability(input.actorId, existing, 'edit');
    this.assertRefsInWorkspace(existing.household_id, [
      { table: 'accounts', id: input.account_id, label: 'account' },
      { table: 'categories', id: input.category_id, label: 'category' },
      ...(input.split_lines ?? []).map((line) => ({
        table: 'categories' as const, id: line.category_id, label: 'category',
      })),
    ]);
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

  async softDeleteTransaction(id: string, actorId: MemberId): Promise<void> {
    const snap = this.ensureSnapshot();
    const target = snap.transactions.find((t) => t.id === id);
    if (!target) return;
    this.assertRowWritable(target);
    this.assertRowCapability(actorId, target, 'delete');
    target.is_deleted = 1;
    target.updated_at = nowIsoUtc();
    this.persist();
  }

  async restoreTransaction(id: string, actorId: MemberId): Promise<void> {
    const snap = this.ensureSnapshot();
    const index = snap.transactions.findIndex((t) => t.id === id);
    if (index < 0) return;
    this.assertRowWritable(snap.transactions[index]);
    this.assertRowCapability(actorId, snap.transactions[index], 'edit');
    snap.transactions[index] = applyTransactionRestore(snap.transactions[index], nowIsoUtc());
    this.persist();
  }

  async createRenewal(input: CreateRenewalInput): Promise<RecurringRenewal> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId);
    this.assertRefsInWorkspace(workspaceId, [
      { table: 'categories', id: input.category_id, label: 'category' },
      { table: 'accounts', id: input.account_id, label: 'account' },
    ]);
    const snap = this.ensureSnapshot();
    const record: RecurringRenewal = {
      ...createSyncMetadata({
        id: generateId(),
        household_id: workspaceId,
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
    const actorId = options.actorId ?? options.createdBy;
    if (options.createTransaction) this.assertCanAuthor(options.createdBy, actorId);
    const snap = this.ensureSnapshot();
    const renewal = snap.recurring_renewals.find((r) => r.id === options.renewalId);
    if (!renewal) throw new Error('Renewal not found.');
    this.assertRowWritable(renewal);
    this.assertRowCapability(actorId, renewal, 'edit');
    this.assertRefsInWorkspace(renewal.household_id, [
      { table: 'accounts', id: options.accountId, label: 'account' },
    ]);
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
          household_id: renewal.household_id,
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

  async softDeleteRenewal(id: string, actorId: MemberId): Promise<void> {
    const snap = this.ensureSnapshot();
    const target = snap.recurring_renewals.find((r) => r.id === id);
    if (!target) return;
    this.assertRowWritable(target);
    this.assertRowCapability(actorId, target, 'delete');
    target.is_deleted = 1;
    target.updated_at = nowIsoUtc();
    this.persist();
  }

  async updateRenewal(input: UpdateRenewalInput): Promise<RecurringRenewal> {
    const snap = this.ensureSnapshot();
    const index = snap.recurring_renewals.findIndex((r) => r.id === input.id);
    if (index < 0) throw new Error('Renewal not found.');
    const existing = this.assertRowWritable(snap.recurring_renewals[index]);
    this.assertRowCapability(input.actorId, existing, 'edit');
    this.assertRefsInWorkspace(existing.household_id, [
      { table: 'categories', id: input.category_id, label: 'category' },
      { table: 'accounts', id: input.account_id, label: 'account' },
    ]);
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

  async restoreRenewal(id: string, actorId: MemberId): Promise<void> {
    const snap = this.ensureSnapshot();
    const index = snap.recurring_renewals.findIndex((r) => r.id === id);
    if (index < 0) return;
    this.assertRowWritable(snap.recurring_renewals[index]);
    this.assertRowCapability(actorId, snap.recurring_renewals[index], 'edit');
    snap.recurring_renewals[index] = applyRenewalRestore(snap.recurring_renewals[index], nowIsoUtc());
    this.persist();
  }

  async createAttachment(input: CreateAttachmentInput): Promise<Attachment> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId);
    this.assertRefsInWorkspace(workspaceId, [
      {
        table: input.linked_entity_type === 'renewal' ? 'recurring_renewals' : 'transactions',
        id: input.linked_entity_id,
        label: 'linked record',
      },
    ]);
    const snap = this.ensureSnapshot();
    const record: Attachment = {
      ...createSyncMetadata({
        id: generateId(),
        household_id: workspaceId,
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

  async softDeleteAttachment(id: string, actorId: MemberId): Promise<void> {
    const snap = this.ensureSnapshot();
    const target = snap.attachments.find((a) => a.id === id);
    if (!target) return;
    this.assertRowWritable(target);
    this.assertRowCapability(actorId, target, 'delete');
    target.is_deleted = 1;
    target.updated_at = nowIsoUtc();
    this.persist();
  }

  async updateAttachment(input: UpdateAttachmentInput): Promise<Attachment> {
    const snap = this.ensureSnapshot();
    const index = snap.attachments.findIndex((a) => a.id === input.id);
    if (index < 0) throw new Error('Vault item not found.');
    const existing = this.assertRowWritable(snap.attachments[index]);
    this.assertRowCapability(input.actorId, existing, 'edit');
    this.assertRefsInWorkspace(existing.household_id, [
      {
        table: input.linked_entity_type === 'renewal' ? 'recurring_renewals' : 'transactions',
        id: input.linked_entity_id,
        label: 'linked record',
      },
    ]);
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

  async restoreAttachment(id: string, actorId: MemberId): Promise<void> {
    const snap = this.ensureSnapshot();
    const index = snap.attachments.findIndex((a) => a.id === id);
    if (index < 0) return;
    this.assertRowWritable(snap.attachments[index]);
    this.assertRowCapability(actorId, snap.attachments[index], 'edit');
    snap.attachments[index] = applyAttachmentRestore(snap.attachments[index], nowIsoUtc());
    this.persist();
  }


  async createBudget(input: CreateBudgetInput): Promise<CategoryBudget> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const error = budgetWriteError(
      snap.household_members.filter((m) => m.household_id === workspaceId),
      snap.category_budgets.filter((b) => b.household_id === workspaceId),
      snap.categories.filter((c) => c.household_id === workspaceId),
      {
      actorId: input.actorId ?? input.created_by,
      category_id: input.category_id,
      member_id: input.member_id,
        monthly_amount: input.monthly_amount,
      }
    );
    if (error) throw new Error(error);
    const record: CategoryBudget = {
      ...createSyncMetadata({
        id: generateId(),
        household_id: workspaceId,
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
    const existing = this.assertRowWritable(snap.category_budgets[index]);
    this.assertCanAuthor(input.actorId, input.actorId, 'manage_budgets_goals');
    const existingScoped = scopedRecordWriteError(snap.household_members, input.actorId, existing.member_id, 'budgets');
    if (existingScoped) throw new Error(existingScoped);
    const error = budgetWriteError(snap.household_members, snap.category_budgets, snap.categories, {
      actorId: input.actorId,
      category_id: input.category_id,
      member_id: input.member_id,
      monthly_amount: input.monthly_amount,
      editingId: input.id,
    });
    if (error) throw new Error(error);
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
    this.assertCanAuthor(actorId, actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const target = snap.category_budgets.find((b) => b.id === id);
    if (!target) return;
    this.assertRowWritable(target);
    const scoped = scopedRecordWriteError(snap.household_members, actorId, target.member_id, 'budgets');
    if (scoped) throw new Error(scoped);
    target.is_deleted = 1;
    target.updated_at = nowIsoUtc();
    this.persist();
  }

  async restoreBudget(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId, actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const index = snap.category_budgets.findIndex((b) => b.id === id);
    if (index < 0) return;
    this.assertRowWritable(snap.category_budgets[index]);
    const scoped = scopedRecordWriteError(snap.household_members, actorId, snap.category_budgets[index].member_id, 'budgets');
    if (scoped) throw new Error(scoped);
    snap.category_budgets[index] = applyBudgetRestore(snap.category_budgets[index], nowIsoUtc());
    this.persist();
  }

  async createTemplate(input: TemplateInput): Promise<RecurringTemplate> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId);
    this.assertRefsInWorkspace(workspaceId, [
      { table: 'accounts', id: input.account_id, label: 'account' },
      { table: 'categories', id: input.category_id, label: 'category' },
    ]);
    const snap = this.ensureSnapshot();
    const record: RecurringTemplate = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by, visibility: input.visibility ?? 'shared' }),
      account_id: input.account_id, category_id: input.category_id, type: input.type,
      amount: Math.abs(input.amount), title: input.title.trim(), notes: input.notes?.trim() || null,
      tags: normalizeTags(input.tags ?? []), frequency: input.frequency,
      next_due_date: input.next_due_date, last_confirmed_at: null, is_sample: 0,
    };
    snap.recurring_templates.push(record); this.persist(); return record;
  }
  async updateTemplate(id: string, input: TemplateInput): Promise<RecurringTemplate> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId);
    const snap = this.ensureSnapshot();
    const i = snap.recurring_templates.findIndex((x) => x.id === id);
    if (i < 0) throw new Error('Template not found.');
    this.assertRowWritable(snap.recurring_templates[i]);
    this.assertRowCapability(input.actorId ?? input.created_by, snap.recurring_templates[i], 'edit');
    this.assertRefsInWorkspace(workspaceId, [
      { table: 'accounts', id: input.account_id, label: 'account' },
      { table: 'categories', id: input.category_id, label: 'category' },
    ]);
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
    if (t) { this.assertRowWritable(t); this.assertRowCapability(actorId, t, 'delete'); t.is_deleted = 1; t.updated_at = nowIsoUtc(); this.persist(); }
  }
  async restoreTemplate(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId);
    const t = this.ensureSnapshot().recurring_templates.find((x) => x.id === id);
    if (t) { this.assertRowWritable(t); this.assertRowCapability(actorId, t, 'edit'); t.is_deleted = 0; t.updated_at = nowIsoUtc(); this.persist(); }
  }
  async confirmTemplate(id: string, actorId: MemberId, todayIso: string): Promise<Transaction> {
    this.assertCanAuthor(actorId);
    const snap = this.ensureSnapshot();
    const t = snap.recurring_templates.find((x) => x.id === id && x.is_deleted === 0);
    if (!t) throw new Error('Template not found.');
    this.assertRowWritable(t);
    this.assertRowCapability(actorId, t, 'edit');
    const tx = await this.createTransaction({
      account_id: t.account_id, category_id: t.category_id, type: t.type, amount: t.amount,
      occurred_at: t.next_due_date, title: t.title, notes: t.notes, tags: t.tags,
      created_by: t.created_by, actorId, visibility: t.visibility,
    });
    t.last_confirmed_at = todayIso; t.next_due_date = nextTemplateDue(t, todayIso); t.updated_at = nowIsoUtc();
    this.persist(); return tx;
  }
  async skipTemplate(id: string, actorId: MemberId, todayIso: string): Promise<void> {
    this.assertCanAuthor(actorId);
    const t = this.ensureSnapshot().recurring_templates.find((x) => x.id === id && x.is_deleted === 0);
    if (!t) throw new Error('Template not found.');
    this.assertRowWritable(t);
    this.assertRowCapability(actorId, t, 'edit');
    t.next_due_date = nextTemplateDue(t, todayIso); t.updated_at = nowIsoUtc(); this.persist();
  }

  async createGoal(input: GoalInput): Promise<SavingsGoal> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const error = goalWriteError(snap.household_members, input.actorId ?? input.created_by, input);
    if (error) throw new Error(error);
    const record: SavingsGoal = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by,
        visibility: input.member_id === null ? 'shared' : 'private' }),
      name: input.name.trim(), icon: input.icon ?? 'flag-outline',
      target_amount: Math.abs(input.target_amount), target_date: input.target_date ?? null,
      member_id: input.member_id, status: 'active', started_at: todayIsoDate(),
      completed_at: null, notes: input.notes?.trim() || null, is_sample: 0,
    };
    snap.savings_goals.push(record); this.persist(); return record;
  }
  async updateGoal(input: UpdateGoalInput): Promise<SavingsGoal> {
    const snap = this.ensureSnapshot();
    const i = snap.savings_goals.findIndex((g) => g.id === input.id);
    if (i < 0) throw new Error('Goal not found.');
    const existing = this.assertRowWritable(snap.savings_goals[i]);
    this.assertCanAuthor(input.created_by, input.actorId, 'manage_budgets_goals');
    // Scope (member_id) never changes after creation: contributions carry
    // the goal's visibility, so moving scope would leak or hide them.
    const error = goalWriteError(snap.household_members, input.actorId ?? input.created_by,
      { ...input, member_id: existing.member_id });
    if (error) throw new Error(error);
    const status = input.status ?? existing.status;
    const updated: SavingsGoal = { ...existing,
      name: input.name.trim(), icon: input.icon ?? existing.icon,
      target_amount: Math.abs(input.target_amount), target_date: input.target_date ?? null,
      status, completed_at: status === 'completed' ? (existing.completed_at ?? todayIsoDate()) : null,
      notes: input.notes?.trim() || null, updated_at: nowIsoUtc() };
    snap.savings_goals[i] = updated; this.persist(); return updated;
  }
  async softDeleteGoal(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId, actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const g = snap.savings_goals.find((x) => x.id === id);
    if (g) {
      this.assertRowWritable(g);
      const scoped = scopedRecordWriteError(snap.household_members, actorId, g.member_id, 'goals');
      if (scoped) throw new Error(scoped);
      g.is_deleted = 1; g.updated_at = nowIsoUtc(); this.persist();
    }
  }
  async restoreGoal(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId, actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const g = snap.savings_goals.find((x) => x.id === id);
    if (g) {
      this.assertRowWritable(g);
      const scoped = scopedRecordWriteError(snap.household_members, actorId, g.member_id, 'goals');
      if (scoped) throw new Error(scoped);
      g.is_deleted = 0; g.updated_at = nowIsoUtc(); this.persist();
    }
  }
  async addContribution(input: ContributionInput): Promise<GoalContribution> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const goal = snap.savings_goals.find((g) => g.id === input.goal_id && g.is_deleted === 0);
    if (!goal) throw new Error('Goal not found.');
    this.assertRowWritable(goal);
    this.assertRefsInWorkspace(workspaceId, [
      { table: 'transactions', id: input.transaction_id, label: 'entry' },
    ]);
    const error = scopedWriteError(snap.household_members, input.actorId ?? input.created_by, goal.member_id, 'goals');
    if (error) throw new Error(error);
    if (!input.amount) throw new Error('Enter an amount above 0.');
    const record: GoalContribution = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by, visibility: goal.visibility }),
      goal_id: goal.id, amount: input.amount, occurred_at: input.occurred_at,
      note: input.note?.trim() || null, transaction_id: input.transaction_id ?? null, is_sample: 0,
    };
    snap.goal_contributions.push(record); this.persist(); return record;
  }
  async softDeleteContribution(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId, actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const c = snap.goal_contributions.find((x) => x.id === id);
    if (c) {
      this.assertRowWritable(c);
      const goal = snap.savings_goals.find((g) => g.id === c.goal_id);
      const scoped = scopedRecordWriteError(snap.household_members, actorId, goal?.member_id ?? null, 'goals');
      if (scoped) throw new Error(scoped);
      c.is_deleted = 1; c.updated_at = nowIsoUtc(); this.persist();
    }
  }
  async restoreContribution(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId, actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const c = snap.goal_contributions.find((x) => x.id === id);
    if (c) {
      this.assertRowWritable(c);
      const goal = snap.savings_goals.find((g) => g.id === c.goal_id);
      const scoped = scopedRecordWriteError(snap.household_members, actorId, goal?.member_id ?? null, 'goals');
      if (scoped) throw new Error(scoped);
      c.is_deleted = 0; c.updated_at = nowIsoUtc(); this.persist();
    }
  }
  async createWealthItem(input: WealthInput): Promise<WealthItem> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const error = wealthWriteError(snap.household_members, input.actorId ?? input.created_by, input);
    if (error) throw new Error(error);
    const record: WealthItem = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by,
        visibility: input.member_id === null ? 'shared' : 'private' }),
      name: input.name.trim(), kind: input.kind, category: input.category,
      member_id: input.member_id, value: Math.abs(input.value),
      as_of_date: input.as_of_date, notes: input.notes?.trim() || null, is_sample: 0,
    };
    snap.wealth_items.push(record); this.persist(); return record;
  }
  async updateWealthItem(id: string, input: WealthInput): Promise<WealthItem> {
    const snap = this.ensureSnapshot();
    const i = snap.wealth_items.findIndex((x) => x.id === id);
    if (i < 0) throw new Error('Entry not found.');
    const existing = this.assertRowWritable(snap.wealth_items[i]);
    this.assertCanAuthor(input.created_by, input.actorId, 'manage_budgets_goals');
    const error = wealthWriteError(snap.household_members, input.actorId ?? input.created_by,
      { ...input, member_id: existing.member_id });
    if (error) throw new Error(error);
    const updated: WealthItem = { ...existing,
      name: input.name.trim(), kind: input.kind, category: input.category,
      value: Math.abs(input.value), as_of_date: input.as_of_date,
      notes: input.notes?.trim() || null, updated_at: nowIsoUtc() };
    snap.wealth_items[i] = updated; this.persist(); return updated;
  }
  async softDeleteWealthItem(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId, actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const w = snap.wealth_items.find((x) => x.id === id);
    if (w) {
      this.assertRowWritable(w);
      const scoped = scopedRecordWriteError(snap.household_members, actorId, w.member_id, 'net-worth entries');
      if (scoped) throw new Error(scoped);
      w.is_deleted = 1; w.updated_at = nowIsoUtc(); this.persist();
    }
  }
  async restoreWealthItem(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId, actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const w = snap.wealth_items.find((x) => x.id === id);
    if (w) {
      this.assertRowWritable(w);
      const scoped = scopedRecordWriteError(snap.household_members, actorId, w.member_id, 'net-worth entries');
      if (scoped) throw new Error(scoped);
      w.is_deleted = 0; w.updated_at = nowIsoUtc(); this.persist();
    }
  }
  async saveNetWorthSnapshot(input: SnapshotInput): Promise<NetWorthSnapshot> {
    const workspaceId = this.assertCanAuthor(input.created_by, input.actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const error = scopedWriteError(snap.household_members, input.actorId ?? input.created_by, input.member_id, 'snapshots');
    if (error) throw new Error(error);
    const record: NetWorthSnapshot = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by,
        visibility: input.member_id === null ? 'shared' : 'private' }),
      member_id: input.member_id, snapshot_date: input.snapshot_date,
      assets_total: input.assets_total, liabilities_total: input.liabilities_total,
      net_worth: input.assets_total - input.liabilities_total,
      breakdown: input.breakdown, is_sample: 0,
    };
    snap.net_worth_snapshots.push(record); this.persist(); return record;
  }
  async softDeleteSnapshot(id: string, actorId: MemberId): Promise<void> {
    this.assertCanAuthor(actorId, actorId, 'manage_budgets_goals');
    const snap = this.ensureSnapshot();
    const r = snap.net_worth_snapshots.find((x) => x.id === id);
    if (r) {
      this.assertRowWritable(r);
      const scoped = scopedRecordWriteError(snap.household_members, actorId, r.member_id, 'snapshots');
      if (scoped) throw new Error(scoped);
      r.is_deleted = 1; r.updated_at = nowIsoUtc(); this.persist();
    }
  }

  async loadSampleData(actorId: MemberId): Promise<void> {
    this.assertCapability(actorId, 'manage_sample_data', this.activeWorkspace()?.id);
    const snap = this.ensureSnapshot();
    const workspace = this.activeWorkspace();
    if (!workspace) throw new Error('No workspace is open.');
    const archived = archivedWorkspaceWriteError(workspace);
    if (archived) throw new Error(archived);
    const owner = snap.household_members.find(
      (m) => m.household_id === workspace.id && m.is_deleted === 0 &&
        m.status === 'active' && m.role === 'owner'
    );
    if (!owner) throw new Error('This workspace has no owner.');
    // Sample rows reference the household category template; make sure
    // this workspace has those categories (missing only, never overwrite).
    const knownCategories = new Set(snap.categories.map((c) => c.id));
    snap.categories.push(
      ...buildWorkspaceCategories('household', workspace.id, owner.id)
        .filter((c) => !knownCategories.has(c.id))
    );
    // Demo entries need a second member in THIS workspace: reuse an
    // existing non-owner, or add the sample member for this workspace.
    let second = snap.household_members.find(
      (m) => m.household_id === workspace.id && m.is_deleted === 0 &&
        m.status === 'active' && m.role !== 'owner'
    );
    if (!second) {
      second = buildSampleSecondMember(nowIsoUtc(), workspace.id, owner.id);
      const known = snap.household_members.find((m) => m.id === second!.id);
      if (known) {
        known.is_deleted = 0;
        known.status = 'active';
        second = known;
      } else {
        snap.household_members.push(second);
      }
    }
    const sample = buildSampleData(new Date(), second.id, workspace.id, owner.id);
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
    snap.savings_goals = mergeRecordsLww(snap.savings_goals, sample.savings_goals ?? []);
    snap.goal_contributions = mergeRecordsLww(snap.goal_contributions, sample.goal_contributions ?? []);
    snap.wealth_items = mergeRecordsLww(snap.wealth_items, sample.wealth_items ?? []);
    this.persist();
  }

  async clearSampleData(actorId: MemberId): Promise<void> {
    this.assertCapability(actorId, 'manage_sample_data', this.activeWorkspace()?.id);
    const snap = this.ensureSnapshot();
    const workspace = this.activeWorkspace();
    if (!workspace) throw new Error('No workspace is open.');
    const archived = archivedWorkspaceWriteError(workspace);
    if (archived) throw new Error(archived);
    // Purge sample rows from the active workspace only (#35).
    const keep = <T extends { is_sample: 0 | 1; household_id: string }>(rows: T[]) =>
      rows.filter((r) => !(r.is_sample === 1 && r.household_id === workspace.id));
    snap.category_budgets = keep(snap.category_budgets);
    snap.recurring_templates = keep(snap.recurring_templates);
    snap.goal_contributions = keep(snap.goal_contributions);
    snap.savings_goals = keep(snap.savings_goals);
    snap.wealth_items = keep(snap.wealth_items);
    snap.net_worth_snapshots = keep(snap.net_worth_snapshots);
    snap.attachments = keep(snap.attachments);
    snap.transactions = keep(snap.transactions);
    snap.recurring_renewals = keep(snap.recurring_renewals);
    const purge = new Set(
      sampleAccountsToPurge(snap).filter((id) =>
        snap.accounts.some((a) => a.id === id && a.household_id === workspace.id)
      )
    );
    // Derived sample accounts in non-default workspaces: purge when no
    // remaining record in this workspace references them.
    for (const account of snap.accounts) {
      if (account.is_sample !== 1 || account.household_id !== workspace.id) continue;
      const referenced =
        snap.transactions.some((t) => t.account_id === account.id) ||
        snap.recurring_renewals.some((r) => r.account_id === account.id) ||
        snap.recurring_templates.some((t) => t.account_id === account.id);
      if (!referenced) purge.add(account.id);
    }
    snap.accounts = snap.accounts.filter((a) => !purge.has(a.id));
    this.persist();
  }

  async recordExport(input: { actorId: MemberId; detail: string }): Promise<void> {
    const workspace = this.activeWorkspace();
    if (!workspace) throw new Error('No workspace is open.');
    this.assertCapability(input.actorId, 'export_backup', workspace.id);
    this.appendAudit({
      workspaceId: workspace.id, actorId: input.actorId,
      action: 'backup_exported', targetType: 'backup', detail: input.detail,
    });
    this.persist();
  }

  async importBackup(
    payload: BackupPayload,
    targetWorkspaceId: string | undefined,
    actorId: MemberId
  ): Promise<{ mergedCount: number }> {
    const snap = this.ensureSnapshot();
    payload = { ...payload, tables: migrateLegacySnapshot(payload.tables).snapshot };
    const target = targetWorkspaceId ?? this.activeWorkspace()?.id ?? DEFAULT_HOUSEHOLD_ID;
    // #36: importing a backup over a workspace is owner/admin only.
    this.assertCapability(actorId, 'import_backup', target);
    const prepared = prepareBackupImportTables({
      payload,
      local: snap,
      targetWorkspaceId: target,
    });
    payload = { ...payload, tables: prepared.tables };
    // Archived workspaces are read-only, including via import.
    const touched = new Set(
      payload.tables.households.map((h) => h.id).concat(
        prepared.remapped || payload.scope !== 'all' ? [target] : []
      )
    );
    for (const id of touched) {
      const local = this.workspaceById(id);
      if (local?.status === 'archived' && payload.scope === 'all') {
        // An all-workspaces restore may bring back an archived workspace
        // as archived; it must not silently un-archive or edit a local
        // archived workspace whose rows are newer locally (LWW decides).
        continue;
      }
      const archived = archivedWorkspaceWriteError(local);
      if (archived) throw new Error(`${archived} Import into an active workspace instead.`);
    }
    const mergedMembers = mergeRecordsLww(snap.household_members, payload.tables.household_members);
    const invariant = ownerInvariantError(mergedMembers);
    if (invariant) throw new Error(`Backup import would break a workspace: ${invariant}`);
    snap.households = mergeRecordsLww(snap.households, payload.tables.households);
    snap.household_members = mergedMembers;
    snap.accounts = mergeRecordsLww(snap.accounts, payload.tables.accounts);
    snap.categories = mergeRecordsLww(snap.categories, payload.tables.categories);
    snap.recurring_renewals = mergeRecordsLww(snap.recurring_renewals, payload.tables.recurring_renewals);
    snap.transactions = mergeRecordsLww(snap.transactions, payload.tables.transactions);
    snap.attachments = mergeRecordsLww(snap.attachments, payload.tables.attachments);
    snap.category_budgets = mergeRecordsLww(snap.category_budgets, payload.tables.category_budgets ?? []);
    snap.recurring_templates = mergeRecordsLww(snap.recurring_templates, payload.tables.recurring_templates ?? []);
    snap.savings_goals = mergeRecordsLww(snap.savings_goals, payload.tables.savings_goals ?? []);
    snap.goal_contributions = mergeRecordsLww(snap.goal_contributions, payload.tables.goal_contributions ?? []);
    snap.wealth_items = mergeRecordsLww(snap.wealth_items, payload.tables.wealth_items ?? []);
    snap.net_worth_snapshots = mergeRecordsLww(snap.net_worth_snapshots, payload.tables.net_worth_snapshots ?? []);
    // Append-only (#36): union by id; an import never rewrites history.
    snap.audit_log = mergeAuditLog(snap.audit_log ?? [], payload.tables.audit_log ?? []);
    this.appendAudit({
      workspaceId: target, actorId, action: 'backup_imported',
      targetType: 'backup',
      detail: payload.scope === 'all' ? 'all workspaces' : 'one workspace',
    });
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
      (payload.tables.recurring_templates?.length ?? 0) +
      (payload.tables.savings_goals?.length ?? 0) +
      (payload.tables.goal_contributions?.length ?? 0) +
      (payload.tables.wealth_items?.length ?? 0) +
      (payload.tables.net_worth_snapshots?.length ?? 0) +
      (payload.tables.audit_log?.length ?? 0);
    return { mergedCount };
  }
}
