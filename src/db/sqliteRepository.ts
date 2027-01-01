import * as SQLite from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';

import {
  DEFAULT_HOUSEHOLD_ID,
  DEFAULT_OWNER_MEMBER_ID,
  type Account,
  type Attachment,
  type AuditAction,
  type AuditLogEntry,
  type AuditTargetType,
  type BackupPayload,
  type Category,
  type CategoryBudget,
  type DatabaseSnapshot,
  type GoalContribution,
  type NetWorthBreakdown,
  type NetWorthSnapshot,
  type SavingsGoal,
  type WealthItem,
  type DevicePreferences,
  type Household,
  type HouseholdMember,
  type MemberId,
  type MemberRole,
  type RecurringRenewal,
  type RecurringTemplate,
  type Transaction,
  type WorkspaceType,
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
import {
  advanceRenewalDueDate,
  applyAttachmentUpdate,
  applyRenewalUpdate,
  applyTransactionUpdate,
  todayIsoDate,
} from '../utils/finance';
import { applyBudgetRestore, applyBudgetUpdate, budgetWriteError } from '../utils/budgets';
import { resolveOnboardingFlag, sampleAccountsToReflag } from '../utils/onboarding';
import { nextTemplateDue, normalizeTags, parseSplitColumn, parseTagsColumn, splitError } from '../utils/ledger';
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
import { createSyncMetadata, nowIsoUtc, resolveLastWriteWins } from '../utils/sync';
import type {
  CreateAccountInput,
  CreateAttachmentInput,
  CreateBudgetInput,
  CreateRenewalInput,
  ContributionInput,
  CreateTransactionInput,
  GoalInput,
  KhazanixRepository,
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
import { MIGRATIONS } from './schema';
import { buildBaseCatalog, buildSampleData, buildSampleSecondMember, buildWorkspaceCategories } from './seedData';

const DB_NAME = 'khazanix.db';
const PREFS_KEY = 'khazanix.device_prefs.v1';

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

type TxRow = Omit<Transaction, 'tags' | 'split_lines'> & { tags: string | null; split_lines: string | null };
type TemplateRow = Omit<RecurringTemplate, 'tags'> & { tags: string | null };
const decodeTx = (r: TxRow): Transaction => ({ ...r, tags: parseTagsColumn(r.tags), split_lines: parseSplitColumn(r.split_lines) });
const decodeTemplate = (r: TemplateRow): RecurringTemplate => ({ ...r, tags: parseTagsColumn(r.tags) });
type SnapshotRow = Omit<NetWorthSnapshot, 'breakdown'> & { breakdown: string | NetWorthBreakdown | null };
const EMPTY_BREAKDOWN: NetWorthBreakdown = { account_assets: 0, card_liabilities: 0, manual_assets: 0, manual_liabilities: 0 };
const decodeSnapshot = (r: SnapshotRow): NetWorthSnapshot => {
  let breakdown = EMPTY_BREAKDOWN;
  if (r.breakdown && typeof r.breakdown === 'object') breakdown = { ...EMPTY_BREAKDOWN, ...r.breakdown };
  else if (typeof r.breakdown === 'string' && r.breakdown.trim()) {
    try { breakdown = { ...EMPTY_BREAKDOWN, ...(JSON.parse(r.breakdown) as NetWorthBreakdown) }; } catch { /* keep empty */ }
  }
  return { ...r, breakdown };
};

export class SqliteKhazanixRepository implements KhazanixRepository {
  private db: SQLite.SQLiteDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  private async getDb(): Promise<SQLite.SQLiteDatabase> {
    if (!this.db) {
      await this.initialize();
    }
    if (!this.db) {
      throw new Error('SQLite database failed to initialize.');
    }
    return this.db;
  }

  async initialize(): Promise<void> {
    if (this.db) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      await this.runMigrations(db);
      this.db = db;

      await this.ensureBaseCatalog(db);
      await this.reflagKnownSampleAccounts(db);

      // UI-4/D4: sample data is opt-in during onboarding — never pre-loaded.
      // Existing installs (pre-UI-4 prefs or any data) are marked onboarded
      // and are never forced through setup.
      const storedPrefs = await this.readStoredPreferences();
      const snapshot = await this.getSnapshot();
      const onboarded = resolveOnboardingFlag(storedPrefs, snapshot);
      if (!storedPrefs || storedPrefs.has_completed_onboarding !== onboarded || !storedPrefs.has_initialized_seed) {
        await this.updatePreferences({
          has_initialized_seed: true,
          has_completed_onboarding: onboarded,
        });
      }
    })();

    try {
      await this.initPromise;
    } catch (error) {
      this.initPromise = null;
      throw error;
    }
  }

  private async runMigrations(db: SQLite.SQLiteDatabase): Promise<void> {
    const versionRow = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    let currentVersion = versionRow?.user_version ?? 0;

    for (const migration of MIGRATIONS) {
      if (migration.version > currentVersion) {
        // Table-rebuild migrations (v2) must run with FK enforcement off:
        // dropping a parent table with FK on would cascade-delete children.
        // The pragma is a no-op inside a transaction, so toggle around it.
        await db.execAsync('PRAGMA foreign_keys = OFF;');
        try {
          await db.withExclusiveTransactionAsync(async (txn) => {
            await txn.execAsync(migration.sql);
            await txn.execAsync(`PRAGMA user_version = ${migration.version};`);
          });
        } finally {
          await db.execAsync('PRAGMA foreign_keys = ON;');
        }
        currentVersion = migration.version;
      }
    }
  }

  private async ensureBaseCatalog(db: SQLite.SQLiteDatabase): Promise<void> {
    const countRow = await db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) as count FROM households'
    );
    const isFirstRun = (countRow?.count ?? 0) === 0;

    const catalog = buildBaseCatalog();
    await db.withExclusiveTransactionAsync(async (txn) => {
      // Categories merge on every launch (INSERT OR IGNORE by stable id) so
      // catalog additions reach existing installs without duplication.
      // Household/members seed first-run only. Accounts are never seeded
      // here (UI-4/D4): real accounts come from onboarding/Settings,
      // sample accounts only via opt-in loadSampleData.
      if (!isFirstRun) {
        for (const c of catalog.categories) {
          await txn.runAsync(
            `INSERT OR IGNORE INTO categories (
              id, household_id, created_by, updated_at, is_deleted, visibility,
              name, parent_id, kind, icon, color, is_sample
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              c.id, c.household_id, c.created_by, c.updated_at, c.is_deleted,
              c.visibility, c.name, c.parent_id, c.kind, c.icon, c.color, c.is_sample,
            ]
          );
        }
        return;
      }
      for (const h of catalog.households) {
        await txn.runAsync(
          `INSERT OR IGNORE INTO households (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            name, currency_code, currency_symbol, workspace_type, icon, status, archived_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            h.id,
            h.household_id,
            h.created_by,
            h.updated_at,
            h.is_deleted,
            h.visibility,
            h.name,
            h.currency_code,
            h.currency_symbol,
            h.workspace_type,
            h.icon,
            h.status,
            h.archived_at,
          ]
        );
      }

      for (const m of catalog.household_members) {
        await txn.runAsync(
          `INSERT OR IGNORE INTO household_members (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            display_name, member_label, person_id, is_placeholder, role, status, color, joined_at, auth_user_id, submits_to_member_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            m.id,
            m.household_id,
            m.created_by,
            m.updated_at,
            m.is_deleted,
            m.visibility,
            m.display_name,
            m.member_label ?? '',
            m.person_id ?? m.id,
            m.is_placeholder ?? (m.role === 'owner' ? 0 : 1),
            m.role,
            m.status,
            m.color,
            m.joined_at,
            m.auth_user_id,
            m.submits_to_member_id ?? null,
          ]
        );
      }

      for (const a of catalog.accounts) {
        await txn.runAsync(
          `INSERT OR IGNORE INTO accounts (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            name, type, institution, opening_balance, last4, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            a.id,
            a.household_id,
            a.created_by,
            a.updated_at,
            a.is_deleted,
            a.visibility,
            a.name,
            a.type,
            a.institution,
            a.opening_balance,
            a.last4,
            a.is_sample,
          ]
        );
      }

      for (const c of catalog.categories) {
        await txn.runAsync(
          `INSERT OR IGNORE INTO categories (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            name, parent_id, kind, icon, color, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            c.id,
            c.household_id,
            c.created_by,
            c.updated_at,
            c.is_deleted,
            c.visibility,
            c.name,
            c.parent_id,
            c.kind,
            c.icon,
            c.color,
            c.is_sample,
          ]
        );
      }
    });
  }

  private async readStoredPreferences(): Promise<Partial<DevicePreferences> | null> {
    try {
      const raw = await Storage.getItemAsync(PREFS_KEY);
      return raw
        ? migrateLegacyPreferences(JSON.parse(raw) as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  /** UI-4 migration: reflag provably-sample seed accounts (see onboarding.ts). */
  private async reflagKnownSampleAccounts(db: SQLite.SQLiteDatabase): Promise<void> {
    const [accounts, transactions, recurring_renewals] = await Promise.all([
      db.getAllAsync<Account>('SELECT * FROM accounts'),
      db.getAllAsync<Transaction>('SELECT * FROM transactions'),
      db.getAllAsync<RecurringRenewal>('SELECT * FROM recurring_renewals'),
    ]);
    for (const id of sampleAccountsToReflag({ accounts, transactions, recurring_renewals })) {
      await db.runAsync('UPDATE accounts SET is_sample = 1 WHERE id = ?', [id]);
    }
  }

  async getSnapshot(): Promise<DatabaseSnapshot> {
    const db = await this.getDb();
    const [
      households,
      household_members,
      accounts,
      categories,
      transactions,
      recurring_renewals,
      attachments,
      category_budgets,
      recurring_templates,
      savings_goals,
      goal_contributions,
      wealth_items,
      net_worth_snapshots,
      audit_log,
    ] = await Promise.all([
      db.getAllAsync<Household>('SELECT * FROM households'),
      db.getAllAsync<HouseholdMember>('SELECT * FROM household_members'),
      db.getAllAsync<Account>('SELECT * FROM accounts ORDER BY name ASC'),
      db.getAllAsync<Category>('SELECT * FROM categories ORDER BY kind ASC, name ASC'),
      db.getAllAsync<TxRow>('SELECT * FROM transactions ORDER BY occurred_at DESC, updated_at DESC'),
      db.getAllAsync<RecurringRenewal>(
        'SELECT * FROM recurring_renewals ORDER BY next_due_date ASC'
      ),
      db.getAllAsync<Attachment>('SELECT * FROM attachments ORDER BY updated_at DESC'),
      db.getAllAsync<CategoryBudget>('SELECT * FROM category_budgets ORDER BY updated_at DESC'),
      db.getAllAsync<TemplateRow>('SELECT * FROM recurring_templates ORDER BY next_due_date ASC'),
      db.getAllAsync<SavingsGoal>('SELECT * FROM savings_goals ORDER BY updated_at DESC'),
      db.getAllAsync<GoalContribution>('SELECT * FROM goal_contributions ORDER BY occurred_at DESC'),
      db.getAllAsync<WealthItem>('SELECT * FROM wealth_items ORDER BY value DESC'),
      db.getAllAsync<SnapshotRow>('SELECT * FROM net_worth_snapshots ORDER BY snapshot_date ASC'),
      db.getAllAsync<AuditLogEntry>('SELECT * FROM audit_log ORDER BY updated_at ASC'),
    ]);

    return {
      households: households.map(normalizeWorkspaceRow),
      household_members: household_members.map((m) => ({
        ...m,
        member_label: m.member_label ?? '',
        person_id: m.person_id || m.id,
        submits_to_member_id: m.submits_to_member_id ?? null,
      })),
      accounts,
      categories,
      transactions: transactions.map(decodeTx),
      recurring_renewals,
      attachments,
      category_budgets,
      recurring_templates: recurring_templates.map(decodeTemplate),
      savings_goals,
      goal_contributions,
      wealth_items,
      net_worth_snapshots: net_worth_snapshots.map(decodeSnapshot),
      audit_log,
    };
  }

  async getPreferences(): Promise<DevicePreferences> {
    try {
      const raw = await Storage.getItemAsync(PREFS_KEY);
      if (!raw) return { ...DEFAULT_PREFS };
      const parsed = migrateLegacyPreferences(JSON.parse(raw) as Record<string, unknown>);
      return { ...DEFAULT_PREFS, ...parsed, theme_preference: normalizeThemePreference(parsed.theme_preference) };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  async updatePreferences(patch: Partial<DevicePreferences>): Promise<DevicePreferences> {
    const current = await this.getPreferences();
    const next: DevicePreferences = { ...current, ...patch };
    await Storage.setItemAsync(PREFS_KEY, JSON.stringify(next));
    return next;
  }

  private async getWorkspaces(db: SQLite.SQLiteDatabase): Promise<Household[]> {
    const rows = await db.getAllAsync<Household>('SELECT * FROM households');
    return rows.map(normalizeWorkspaceRow);
  }

  private async activeWorkspace(db: SQLite.SQLiteDatabase): Promise<Household | null> {
    const workspaces = await this.getWorkspaces(db);
    const prefs = await this.getPreferences();
    const id = resolveActiveWorkspaceId(workspaces, prefs.active_workspace_id);
    return workspaces.find((h) => h.id === id) ?? null;
  }

  private async workspaceById(
    db: SQLite.SQLiteDatabase,
    id: string
  ): Promise<Household | null> {
    const row = await db.getFirstAsync<Household>(
      'SELECT * FROM households WHERE id = ? AND is_deleted = 0 LIMIT 1',
      [id]
    );
    return row ? normalizeWorkspaceRow(row) : null;
  }

  async updateHousehold(patch: {
    name?: string;
    currency_code?: string;
    currency_symbol?: string;
    actorId: MemberId;
  }): Promise<void> {
    const db = await this.getDb();
    const existing = await this.activeWorkspace(db);
    if (!existing) return;
    const members = await this.getMembers(db);
    const actor = members.find(
      (m) => m.id === patch.actorId && m.household_id === existing.id && m.is_deleted === 0
    );
    const error =
      archivedWorkspaceWriteError(existing) ??
      (canManageWorkspace(actor?.role)
        ? null
        : 'Only the owner or an admin of this workspace can change it.');
    if (error) throw new Error(error);
    await db.runAsync(
      `UPDATE households
       SET name = ?, currency_code = ?, currency_symbol = ?, updated_at = ?
       WHERE id = ?`,
      [
        patch.name?.trim() || existing.name,
        patch.currency_code ?? existing.currency_code,
        patch.currency_symbol ?? existing.currency_symbol,
        nowIsoUtc(),
        existing.id,
      ]
    );
  }

  async createWorkspace(input: {
    name: string;
    type: WorkspaceType;
    icon?: string;
    actorId: MemberId;
  }): Promise<Household> {
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const actor = members.find(
      (m) => m.id === input.actorId && m.is_deleted === 0 && m.status === 'active'
    );
    const actorWorkspace = actor ? await this.workspaceById(db, actor.household_id) : null;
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
    const categories = buildWorkspaceCategories(input.type, workspaceId, ownerId, ts);
    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.runAsync(
        `INSERT INTO households (
          id, household_id, created_by, updated_at, is_deleted, visibility,
          name, currency_code, currency_symbol, workspace_type, icon, status, archived_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          workspace.id, workspace.household_id, workspace.created_by, workspace.updated_at,
          workspace.is_deleted, workspace.visibility, workspace.name,
          workspace.currency_code, workspace.currency_symbol, workspace.workspace_type,
          workspace.icon, workspace.status, workspace.archived_at,
        ]
      );
      await txn.runAsync(
        `INSERT INTO household_members (
          id, household_id, created_by, updated_at, is_deleted, visibility,
          display_name, member_label, person_id, is_placeholder, role, status, color, joined_at, auth_user_id, submits_to_member_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          owner.id, owner.household_id, owner.created_by, owner.updated_at,
          owner.is_deleted, owner.visibility, owner.display_name, owner.member_label,
          owner.person_id, owner.is_placeholder, owner.role, owner.status, owner.color,
          owner.joined_at, owner.auth_user_id, owner.submits_to_member_id ?? null,
        ]
      );
      for (const c of categories) {
        await txn.runAsync(
          `INSERT OR IGNORE INTO categories (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            name, parent_id, kind, icon, color, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            c.id, c.household_id, c.created_by, c.updated_at, c.is_deleted,
            c.visibility, c.name, c.parent_id, c.kind, c.icon, c.color, c.is_sample,
          ]
        );
      }
    });
    await this.appendAudit(db, {
      workspaceId, actorId: ownerId, action: 'workspace_created',
      targetType: 'workspace', targetId: workspaceId,
    });
    await this.switchWorkspace(workspaceId);
    return workspace;
  }

  async renameWorkspace(input: {
    id: string;
    name: string;
    icon?: string;
    actorId: MemberId;
  }): Promise<Household> {
    const db = await this.getDb();
    const target = await this.workspaceById(db, input.id);
    if (!target) throw new Error('Workspace not found.');
    const members = await this.getMembers(db);
    const actor = members.find(
      (m) => m.id === input.actorId && m.household_id === input.id && m.is_deleted === 0
    );
    const error = renameWorkspaceError({
      name: input.name,
      actorRole: actor?.role,
      archived: target.status === 'archived',
    });
    if (error) throw new Error(error);
    const updated: Household = {
      ...target,
      name: input.name.trim(),
      icon: input.icon?.trim() || target.icon,
      updated_at: nowIsoUtc(),
    };
    await db.runAsync(
      'UPDATE households SET name = ?, icon = ?, updated_at = ? WHERE id = ?',
      [updated.name, updated.icon, updated.updated_at, updated.id]
    );
    return updated;
  }

  async archiveWorkspace(input: { id: string; actorId: MemberId }): Promise<void> {
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const actor = members.find(
      (m) => m.id === input.actorId && m.household_id === input.id && m.is_deleted === 0
    );
    const workspaces = await this.getWorkspaces(db);
    const error = archiveWorkspaceError({
      households: workspaces,
      workspaceId: input.id,
      actorRole: actor?.role,
    });
    if (error) throw new Error(error);
    const ts = nowIsoUtc();
    await db.runAsync(
      "UPDATE households SET status = 'archived', archived_at = ?, updated_at = ? WHERE id = ?",
      [ts, ts, input.id]
    );
    await this.appendAudit(db, {
      workspaceId: input.id, actorId: input.actorId,
      action: 'workspace_archived', targetType: 'workspace', targetId: input.id,
    });
    const prefs = await this.getPreferences();
    if (prefs.active_workspace_id === input.id) {
      const next = visibleWorkspaces(await this.getWorkspaces(db)).find(
        (h) => h.status === 'active'
      );
      if (next) await this.switchWorkspace(next.id);
    }
  }

  async restoreWorkspace(input: { id: string; actorId: MemberId }): Promise<void> {
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const actor = members.find(
      (m) => m.id === input.actorId && m.household_id === input.id && m.is_deleted === 0
    );
    const error = restoreWorkspaceError({
      households: await this.getWorkspaces(db),
      workspaceId: input.id,
      actorRole: actor?.role,
    });
    if (error) throw new Error(error);
    await db.runAsync(
      "UPDATE households SET status = 'active', archived_at = NULL, updated_at = ? WHERE id = ?",
      [nowIsoUtc(), input.id]
    );
    await this.appendAudit(db, {
      workspaceId: input.id, actorId: input.actorId,
      action: 'workspace_restored', targetType: 'workspace', targetId: input.id,
    });
  }

  async switchWorkspace(id: string): Promise<DevicePreferences> {
    const db = await this.getDb();
    if (!(await this.workspaceById(db, id))) throw new Error('Workspace not found.');
    const next = prefsAfterWorkspaceSwitch(
      await this.getPreferences(),
      id,
      await this.getMembers(db)
    );
    return this.updatePreferences(next);
  }

  private async getMembers(db: SQLite.SQLiteDatabase): Promise<HouseholdMember[]> {
    const rows = await db.getAllAsync<HouseholdMember>('SELECT * FROM household_members');
    return rows.map((m) => ({
      ...m,
      member_label: m.member_label ?? '',
      person_id: m.person_id || m.id,
      submits_to_member_id: m.submits_to_member_id ?? null,
    }));
  }

  /** Append one audit row (#36). No update/delete path exists by design. */
  private async appendAudit(
    db: SQLite.SQLiteDatabase,
    input: {
      workspaceId: string;
      actorId: MemberId;
      action: AuditAction;
      targetType: AuditTargetType;
      targetId?: string | null;
      detail?: string | null;
    }
  ): Promise<void> {
    const entry = buildAuditEntry({ id: generateId(), at: nowIsoUtc(), ...input });
    await db.runAsync(
      `INSERT INTO audit_log (id, household_id, created_by, updated_at, is_deleted, visibility,
        action, target_type, target_id, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id, entry.household_id, entry.created_by, entry.updated_at,
        entry.is_deleted, entry.visibility, entry.action, entry.target_type,
        entry.target_id, entry.detail,
      ]
    );
  }

  /** Capability guard (#36) for the actor in a workspace. */
  private async assertCapability(
    db: SQLite.SQLiteDatabase,
    actorId: MemberId,
    action: CapabilityAction,
    workspaceId?: string
  ): Promise<void> {
    const error = actorCapabilityError(await this.getMembers(db), actorId, action, workspaceId);
    if (error) throw new Error(error);
  }

  /** Row edit/delete guard (#36): private = creator only, any role. */
  private async assertRowCapability(
    db: SQLite.SQLiteDatabase,
    actorId: MemberId,
    row: { created_by: MemberId; household_id: string; visibility: 'shared' | 'private' },
    verb: 'edit' | 'delete'
  ): Promise<void> {
    const error = rowWriteError(await this.getMembers(db), actorId, row, verb);
    if (error) throw new Error(error);
  }

  async addMember(input: {
    name: string;
    role: Exclude<MemberRole, 'owner'>;
    actorId: MemberId;
    member_label?: string;
    is_placeholder?: 0 | 1;
    submits_to_member_id?: MemberId | null;
  }): Promise<HouseholdMember> {
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const actor = members.find((m) => m.id === input.actorId);
    const archived = actor
      ? archivedWorkspaceWriteError(await this.workspaceById(db, actor.household_id))
      : null;
    if (archived) throw new Error(archived);
    const memberId = generateId();
    const error = addMemberError(
      members, input.actorId, input.name, input.role, input.member_label ?? '',
      input.submits_to_member_id ?? null, memberId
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
      color: nextMemberColor(members.filter((m) => m.household_id === actor.household_id)),
      joined_at: ts,
      auth_user_id: null,
      submits_to_member_id: input.submits_to_member_id ?? null,
    };
    await db.runAsync(
      `INSERT INTO household_members (
        id, household_id, created_by, updated_at, is_deleted, visibility,
        display_name, member_label, person_id, is_placeholder, role, status, color, joined_at, auth_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        member.id, member.household_id, member.created_by, member.updated_at,
        member.is_deleted, member.visibility, member.display_name, member.member_label, member.person_id, member.is_placeholder, member.role,
        member.status, member.color, member.joined_at, member.auth_user_id, member.submits_to_member_id ?? null,
      ]
    );
    await this.appendAudit(db, {
      workspaceId: actor.household_id, actorId: input.actorId,
      action: 'member_added', targetType: 'member', targetId: member.id,
      detail: member.role,
    });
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
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const actorRow = members.find((m) => m.id === input.actorId);
    const archived = actorRow
      ? archivedWorkspaceWriteError(await this.workspaceById(db, actorRow.household_id))
      : null;
    if (archived) throw new Error(archived);
    const error = updateMemberError(members, input.actorId, input.id, input);
    if (error) throw new Error(error);
    const member = members.find((m) => m.id === input.id);
    if (!member) throw new Error('Member not found.');
    const updated: HouseholdMember = {
      ...member,
      display_name: input.display_name?.trim() ?? member.display_name,
      member_label: input.member_label?.trim() ?? member.member_label ?? '',
      is_placeholder:
        member.role === 'owner' ? 0 : (input.is_placeholder ?? member.is_placeholder ?? 1),
      role: input.role ?? member.role,
      submits_to_member_id:
        input.submits_to_member_id !== undefined
          ? input.submits_to_member_id
          : (member.submits_to_member_id ?? null),
      updated_at: nowIsoUtc(),
    };
    const invariant = ownerInvariantError(
      members.map((m) => (m.id === updated.id ? updated : m)),
      member.household_id
    );
    if (invariant) throw new Error(invariant);
    await db.runAsync(
      'UPDATE household_members SET display_name = ?, member_label = ?, is_placeholder = ?, role = ?, submits_to_member_id = ?, updated_at = ? WHERE id = ?',
      [
        updated.display_name, updated.member_label, updated.is_placeholder,
        updated.role, updated.submits_to_member_id, updated.updated_at, updated.id,
      ]
    );
    if (updated.role !== member.role) {
      await this.appendAudit(db, {
        workspaceId: member.household_id, actorId: input.actorId,
        action: 'member_role_changed', targetType: 'member', targetId: member.id,
        detail: `${member.role} to ${updated.role}`,
      });
    }
    if ((updated.submits_to_member_id ?? null) !== (member.submits_to_member_id ?? null)) {
      await this.appendAudit(db, {
        workspaceId: member.household_id, actorId: input.actorId,
        action: 'member_approver_changed', targetType: 'member',
        targetId: member.id, detail: updated.submits_to_member_id,
      });
    }
    return updated;
  }

  async removeMember(input: { id: MemberId; actorId: MemberId }): Promise<void> {
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const actorRow = members.find((m) => m.id === input.actorId);
    const archived = actorRow
      ? archivedWorkspaceWriteError(await this.workspaceById(db, actorRow.household_id))
      : null;
    if (archived) throw new Error(archived);
    const error = removeMemberError(members, input.actorId, input.id);
    if (error) throw new Error(error);
    const member = members.find((m) => m.id === input.id);
    // Soft-delete only: their entries stay attributed to them.
    const ts = nowIsoUtc();
    await db.runAsync(
      `UPDATE household_members
       SET is_deleted = 1, status = 'removed', status_changed_at = ?, updated_at = ? WHERE id = ?`,
      [ts, ts, input.id]
    );
    // Nobody can submit to a removed member (#36 pointer integrity).
    await db.runAsync(
      'UPDATE household_members SET submits_to_member_id = NULL, updated_at = ? WHERE submits_to_member_id = ?',
      [ts, input.id]
    );
    if (member) {
      await this.appendAudit(db, {
        workspaceId: member.household_id, actorId: input.actorId,
        action: 'member_removed', targetType: 'member', targetId: member.id,
      });
    }
    const prefs = await this.getPreferences();
    if (prefs.active_member_id === input.id && member) {
      const owner = members.find(
        (m) =>
          m.is_deleted === 0 && m.status === 'active' && m.role === 'owner' &&
          m.household_id === member.household_id
      );
      if (owner) await this.updatePreferences({ active_member_id: owner.id });
    }
  }


  /** Shared #40 transition: status + soft-delete flag + approver cleanup. */
  private async applyMemberStatus(
    db: SQLite.SQLiteDatabase,
    members: HouseholdMember[],
    input: { id: MemberId; actorId: MemberId },
    status: 'inactive' | 'active' | 'left',
    action: 'member_deactivated' | 'member_reactivated' | 'member_left'
  ): Promise<void> {
    const member = members.find((m) => m.id === input.id);
    if (!member) throw new Error('Member not found.');
    const ts = nowIsoUtc();
    await db.runAsync(
      `UPDATE household_members
       SET status = ?, is_deleted = ?, status_changed_at = ?, updated_at = ? WHERE id = ?`,
      [status, status === 'left' ? 1 : 0, ts, ts, input.id]
    );
    if (status !== 'active') {
      // Nobody submits to an inactive/left member (#36 pointer integrity).
      await db.runAsync(
        'UPDATE household_members SET submits_to_member_id = NULL, updated_at = ? WHERE submits_to_member_id = ?',
        [ts, input.id]
      );
    }
    await this.appendAudit(db, {
      workspaceId: member.household_id, actorId: input.actorId,
      action, targetType: 'member', targetId: member.id,
    });
    const prefs = await this.getPreferences();
    if (status !== 'active' && prefs.active_member_id === input.id) {
      const owner = members.find(
        (m) => m.is_deleted === 0 && m.status === 'active' && m.role === 'owner' &&
          m.household_id === member.household_id
      );
      if (owner) await this.updatePreferences({ active_member_id: owner.id });
    }
  }

  async deactivateMember(input: { id: MemberId; actorId: MemberId }): Promise<void> {
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const actorRow = members.find((m) => m.id === input.actorId);
    const archived = actorRow
      ? archivedWorkspaceWriteError(await this.workspaceById(db, actorRow.household_id))
      : null;
    if (archived) throw new Error(archived);
    const error = memberLifecycleError(members, input.actorId, input.id, 'deactivate');
    if (error) throw new Error(error);
    await this.applyMemberStatus(db, members, input, 'inactive', 'member_deactivated');
  }

  async reactivateMember(input: { id: MemberId; actorId: MemberId }): Promise<void> {
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const actorRow = members.find((m) => m.id === input.actorId);
    const archived = actorRow
      ? archivedWorkspaceWriteError(await this.workspaceById(db, actorRow.household_id))
      : null;
    if (archived) throw new Error(archived);
    const error = memberLifecycleError(members, input.actorId, input.id, 'reactivate');
    if (error) throw new Error(error);
    await this.applyMemberStatus(db, members, input, 'active', 'member_reactivated');
  }

  async leaveWorkspace(input: { id: MemberId; actorId: MemberId }): Promise<void> {
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const target = members.find((m) => m.id === input.id);
    const archived = target
      ? archivedWorkspaceWriteError(await this.workspaceById(db, target.household_id))
      : null;
    if (archived) throw new Error(archived);
    const error = memberLifecycleError(members, input.actorId, input.id, 'leave');
    if (error) throw new Error(error);
    await this.applyMemberStatus(db, members, input, 'left', 'member_left');
  }

  async transferOwnership(input: { newOwnerId: MemberId; actorId: MemberId }): Promise<void> {
    const db = await this.getDb();
    const members = await this.getMembers(db);
    const actorRow = members.find((m) => m.id === input.actorId);
    const archived = actorRow
      ? archivedWorkspaceWriteError(await this.workspaceById(db, actorRow.household_id))
      : null;
    if (archived) throw new Error(archived);
    const error = transferOwnershipError(members, input.actorId, input.newOwnerId);
    if (error || !actorRow) throw new Error(error ?? 'Member not found.');
    const ts = nowIsoUtc();
    const next = applyOwnershipTransfer(members, input.actorId, input.newOwnerId, ts);
    const invariant = ownerInvariantError(next, actorRow.household_id);
    if (invariant) throw new Error(invariant);
    await db.runAsync(
      "UPDATE household_members SET role = 'owner', is_placeholder = 0, updated_at = ? WHERE id = ?",
      [ts, input.newOwnerId]
    );
    await db.runAsync(
      "UPDATE household_members SET role = 'admin', updated_at = ? WHERE id = ?",
      [ts, input.actorId]
    );
    await this.appendAudit(db, {
      workspaceId: actorRow.household_id, actorId: input.actorId,
      action: 'ownership_transferred', targetType: 'member', targetId: input.newOwnerId,
    });
  }

  async updateMemberName(memberId: MemberId, displayName: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    const trimmed = displayName.trim();
    if (!trimmed) return;
    const member = await db.getFirstAsync<HouseholdMember>(
      'SELECT * FROM household_members WHERE id = ? LIMIT 1',
      [memberId]
    );
    if (!member) return;
    // Self-rename (onboarding) or owner/admin managing members (#36).
    if (actorId !== memberId) {
      await this.assertCapability(db, actorId, 'manage_members', member.household_id);
    }
    if (archivedWorkspaceWriteError(await this.workspaceById(db, member.household_id))) return;
    await db.runAsync(
      'UPDATE household_members SET display_name = ?, updated_at = ? WHERE id = ?',
      [trimmed, nowIsoUtc(), memberId]
    );
  }

  /**
   * Viewer/unknown-author + workspace write guard (both impls): author
   * must be a writable member of the ACTIVE, non-archived workspace.
   * Returns the workspace id new rows belong to.
   */
  private async assertCanAuthor(
    db: SQLite.SQLiteDatabase,
    authorId: MemberId,
    actorId?: MemberId,
    action: CapabilityAction = 'add_entry'
  ): Promise<string> {
    const workspace = await this.activeWorkspace(db);
    if (!workspace) throw new Error('No workspace is open.');
    const archived = archivedWorkspaceWriteError(workspace);
    if (archived) throw new Error(archived);
    // #36: the member holding the device must hold the capability, even
    // when the entry is attributed to someone else (placeholder/spouse).
    await this.assertCapability(db, actorId ?? authorId, action, workspace.id);
    const members = await this.getMembers(db);
    const author = members.find((m) => m.id === authorId);
    if (author && author.household_id !== workspace.id) {
      throw new Error('That member is not in this workspace. Switch workspace first.');
    }
    const error = authorWriteError(
      members.filter((m) => m.household_id === workspace.id),
      authorId
    );
    if (error) throw new Error(error);
    return workspace.id;
  }

  /** Existing-row guard by id: row must be in the active, non-archived workspace. */
  private async assertRowIdWritable(
    db: SQLite.SQLiteDatabase,
    table: string,
    id: string
  ): Promise<{ household_id: string; created_by: MemberId; visibility: 'shared' | 'private' } | null> {
    const row = await db.getFirstAsync<{
      household_id: string;
      created_by: MemberId;
      visibility: 'shared' | 'private';
    }>(`SELECT household_id, created_by, visibility FROM ${table} WHERE id = ? LIMIT 1`, [id]);
    if (!row) return null;
    const workspace = await this.activeWorkspace(db);
    if (!workspace || row.household_id !== workspace.id) {
      throw new Error('That record is in another workspace. Switch workspace first.');
    }
    const archived = archivedWorkspaceWriteError(workspace);
    if (archived) throw new Error(archived);
    return row;
  }

  /** Delete/restore guard: workspace + capability for that row (#36). */
  private async assertRowIdCapability(
    db: SQLite.SQLiteDatabase,
    table: string,
    id: string,
    actorId: MemberId,
    verb: 'edit' | 'delete'
  ): Promise<void> {
    const row = await this.assertRowIdWritable(db, table, id);
    if (row) await this.assertRowCapability(db, actorId, row, verb);
  }

  /** Personal-record delete/restore guard (#36 scoped rule). */
  private async assertScopedRowId(
    db: SQLite.SQLiteDatabase,
    table: string,
    id: string,
    actorId: MemberId,
    noun: string
  ): Promise<void> {
    await this.assertRowIdWritable(db, table, id);
    await this.assertCanAuthor(db, actorId, actorId, 'manage_budgets_goals');
    const row = await db.getFirstAsync<{ member_id: MemberId | null }>(
      `SELECT member_id FROM ${table} WHERE id = ? LIMIT 1`,
      [id]
    );
    if (!row) return;
    const error = scopedRecordWriteError(
      await this.getMembers(db), actorId, row.member_id, noun
    );
    if (error) throw new Error(error);
  }

  private assertRowWritableSync(
    workspace: Household | null,
    row: { household_id: string }
  ): void {
    if (!workspace || row.household_id !== workspace.id) {
      throw new Error('That record is in another workspace. Switch workspace first.');
    }
    const archived = archivedWorkspaceWriteError(workspace);
    if (archived) throw new Error(archived);
  }

  /** Referenced rows must live in the same workspace. */
  private async assertRefsInWorkspace(
    db: SQLite.SQLiteDatabase,
    workspaceId: string,
    refs: { table: string; id: string | null | undefined; label: string }[]
  ): Promise<void> {
    for (const ref of refs) {
      if (!ref.id) continue;
      const row = await db.getFirstAsync<{ household_id: string }>(
        `SELECT household_id FROM ${ref.table} WHERE id = ? LIMIT 1`,
        [ref.id]
      );
      if (!row || row.household_id !== workspaceId) {
        throw new Error(`That ${ref.label} is not in this workspace.`);
      }
    }
  }

  async createAccount(input: CreateAccountInput): Promise<Account> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId);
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

    await db.runAsync(
      `INSERT INTO accounts (
        id, household_id, created_by, updated_at, is_deleted, visibility,
        name, type, institution, opening_balance, last4, is_sample
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.household_id,
        record.created_by,
        record.updated_at,
        record.is_deleted,
        record.visibility,
        record.name,
        record.type,
        record.institution,
        record.opening_balance,
        record.last4,
        record.is_sample,
      ]
    );
    return record;
  }

  async createTransaction(input: CreateTransactionInput): Promise<Transaction> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId);
    const sErr = splitError(Math.abs(input.amount), input.split_lines ?? []);
    if (sErr) throw new Error(sErr);
    await this.assertRefsInWorkspace(db, workspaceId, [
      { table: 'accounts', id: input.account_id, label: 'account' },
      { table: 'categories', id: input.category_id, label: 'category' },
      { table: 'recurring_renewals', id: input.renewal_id, label: 'renewal' },
      ...(input.split_lines ?? []).map((line) => ({
        table: 'categories', id: line.category_id, label: 'category',
      })),
    ]);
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

    await db.runAsync(
      `INSERT INTO transactions (
        id, household_id, created_by, updated_at, is_deleted, visibility,
        account_id, category_id, type, amount, occurred_at, title, notes,
        trip_tag, renewal_id, tags, split_lines, is_sample
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.household_id,
        record.created_by,
        record.updated_at,
        record.is_deleted,
        record.visibility,
        record.account_id,
        record.category_id,
        record.type,
        record.amount,
        record.occurred_at,
        record.title,
        record.notes,
        record.trip_tag,
        record.renewal_id,
        JSON.stringify(record.tags ?? []),
        JSON.stringify(record.split_lines ?? []),
        record.is_sample,
      ]
    );

    await this.updatePreferences({ last_used_account_id: record.account_id });
    return record;
  }

  async updateTransaction(input: UpdateTransactionInput): Promise<Transaction> {
    const db = await this.getDb();
    const existingRow = await db.getFirstAsync<TxRow>(
      'SELECT * FROM transactions WHERE id = ? LIMIT 1',
      [input.id]
    );
    if (!existingRow) throw new Error('Entry not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), existingRow);
    await this.assertRowCapability(db, input.actorId, existingRow, 'edit');
    await this.assertRefsInWorkspace(db, existingRow.household_id, [
      { table: 'accounts', id: input.account_id, label: 'account' },
      { table: 'categories', id: input.category_id, label: 'category' },
      ...(input.split_lines ?? []).map((line) => ({
        table: 'categories', id: line.category_id, label: 'category',
      })),
    ]);
    const existing = decodeTx(existingRow);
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
        tags: input.tags ?? existing.tags ?? [],
        split_lines: input.split_lines ?? existing.split_lines ?? [],
      },
      nowIsoUtc()
    );
    const uErr = splitError(updated.amount, updated.split_lines ?? []);
    if (uErr) throw new Error(uErr);
    await db.runAsync(
      `UPDATE transactions
       SET account_id = ?, category_id = ?, type = ?, amount = ?, occurred_at = ?,
           title = ?, notes = ?, trip_tag = ?, visibility = ?, tags = ?, split_lines = ?, updated_at = ?
       WHERE id = ?`,
      [
        updated.account_id, updated.category_id, updated.type, updated.amount,
        updated.occurred_at, updated.title, updated.notes, updated.trip_tag,
        updated.visibility, JSON.stringify(updated.tags ?? []), JSON.stringify(updated.split_lines ?? []), updated.updated_at, updated.id,
      ]
    );
    await this.updatePreferences({ last_used_account_id: updated.account_id });
    return updated;
  }

  async softDeleteTransaction(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdCapability(db, 'transactions', id, actorId, 'delete');
    await db.runAsync('UPDATE transactions SET is_deleted = 1, updated_at = ? WHERE id = ?', [
      nowIsoUtc(),
      id,
    ]);
  }

  async restoreTransaction(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdCapability(db, 'transactions', id, actorId, 'edit');
    await db.runAsync('UPDATE transactions SET is_deleted = 0, updated_at = ? WHERE id = ?', [
      nowIsoUtc(),
      id,
    ]);
  }

  async createRenewal(input: CreateRenewalInput): Promise<RecurringRenewal> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId);
    await this.assertRefsInWorkspace(db, workspaceId, [
      { table: 'categories', id: input.category_id, label: 'category' },
      { table: 'accounts', id: input.account_id, label: 'account' },
    ]);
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

    await db.runAsync(
      `INSERT INTO recurring_renewals (
        id, household_id, created_by, updated_at, is_deleted, visibility,
        title, category_id, account_id, amount, frequency, next_due_date,
        auto_debit, provider, policy_number, notes, last_paid_at, reminders_enabled, is_sample
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.household_id,
        record.created_by,
        record.updated_at,
        record.is_deleted,
        record.visibility,
        record.title,
        record.category_id,
        record.account_id,
        record.amount,
        record.frequency,
        record.next_due_date,
        record.auto_debit,
        record.provider,
        record.policy_number,
        record.notes,
        record.last_paid_at,
        record.reminders_enabled ?? 1,
        record.is_sample,
      ]
    );
    return record;
  }

  async markRenewalPaid(options: MarkRenewalPaidOptions): Promise<void> {
    const db = await this.getDb();
    const actorId = options.actorId ?? options.createdBy;
    if (options.createTransaction) await this.assertCanAuthor(db, options.createdBy, actorId);
    const renewal = await db.getFirstAsync<RecurringRenewal>(
      'SELECT * FROM recurring_renewals WHERE id = ? LIMIT 1',
      [options.renewalId]
    );
    if (!renewal) {
      throw new Error('Renewal not found.');
    }
    this.assertRowWritableSync(await this.activeWorkspace(db), renewal);
    await this.assertRowCapability(db, actorId, renewal, 'edit');
    await this.assertRefsInWorkspace(db, renewal.household_id, [
      { table: 'accounts', id: options.accountId, label: 'account' },
    ]);

    const ts = nowIsoUtc();
    const nextDueDate = advanceRenewalDueDate(renewal.next_due_date, renewal.frequency);

    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.runAsync(
        `UPDATE recurring_renewals
         SET last_paid_at = ?, next_due_date = ?, updated_at = ?
         WHERE id = ?`,
        [options.paidDate, nextDueDate, ts, renewal.id]
      );

      if (options.createTransaction) {
        const accountId = options.accountId ?? renewal.account_id;
        if (!accountId) throw new Error('Choose an account to record this payment from.');
        const txId = generateId();
        await txn.runAsync(
          `INSERT INTO transactions (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            account_id, category_id, type, amount, occurred_at, title, notes,
            trip_tag, renewal_id, tags, split_lines, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            txId,
            renewal.household_id,
            options.createdBy,
            ts,
            0,
            renewal.visibility,
            accountId,
            renewal.category_id,
            'expense',
            renewal.amount,
            options.paidDate,
            `${renewal.title} (Renewal)`,
            renewal.policy_number ? `Policy/Ref: ${renewal.policy_number}` : renewal.notes,
            null,
            renewal.id,
            '[]',
            '[]',
            0,
          ]
        );
      }
    });
  }

  async softDeleteRenewal(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdCapability(db, 'recurring_renewals', id, actorId, 'delete');
    await db.runAsync('UPDATE recurring_renewals SET is_deleted = 1, updated_at = ? WHERE id = ?', [
      nowIsoUtc(),
      id,
    ]);
  }

  async updateRenewal(input: UpdateRenewalInput): Promise<RecurringRenewal> {
    const db = await this.getDb();
    const existing = await db.getFirstAsync<RecurringRenewal>(
      'SELECT * FROM recurring_renewals WHERE id = ? LIMIT 1',
      [input.id]
    );
    if (!existing) throw new Error('Renewal not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), existing);
    await this.assertRowCapability(db, input.actorId, existing, 'edit');
    await this.assertRefsInWorkspace(db, existing.household_id, [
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
    await db.runAsync(
      `UPDATE recurring_renewals
       SET title = ?, category_id = ?, account_id = ?, amount = ?, frequency = ?,
           next_due_date = ?, auto_debit = ?, provider = ?, policy_number = ?,
           notes = ?, reminders_enabled = ?, visibility = ?, updated_at = ?
       WHERE id = ?`,
      [
        updated.title, updated.category_id, updated.account_id, updated.amount,
        updated.frequency, updated.next_due_date, updated.auto_debit, updated.provider,
        updated.policy_number, updated.notes, updated.reminders_enabled ?? 1, updated.visibility, updated.updated_at, updated.id,
      ]
    );
    return updated;
  }

  async restoreRenewal(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdCapability(db, 'recurring_renewals', id, actorId, 'edit');
    await db.runAsync('UPDATE recurring_renewals SET is_deleted = 0, updated_at = ? WHERE id = ?', [
      nowIsoUtc(),
      id,
    ]);
  }

  async createAttachment(input: CreateAttachmentInput): Promise<Attachment> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId);
    await this.assertRefsInWorkspace(db, workspaceId, [
      {
        table: input.linked_entity_type === 'renewal' ? 'recurring_renewals' : 'transactions',
        id: input.linked_entity_id,
        label: 'linked record',
      },
    ]);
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

    await db.runAsync(
      `INSERT INTO attachments (
        id, household_id, created_by, updated_at, is_deleted, visibility,
        title, attachment_type, linked_entity_type, linked_entity_id,
        file_name, mime_type, local_file_uri, provider, policy_number, notes, expiry_date, is_sample
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.household_id,
        record.created_by,
        record.updated_at,
        record.is_deleted,
        record.visibility,
        record.title,
        record.attachment_type,
        record.linked_entity_type,
        record.linked_entity_id,
        record.file_name,
        record.mime_type,
        record.local_file_uri,
        record.provider,
        record.policy_number,
        record.notes,
        record.expiry_date ?? null,
        record.is_sample,
      ]
    );
    return record;
  }

  async softDeleteAttachment(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdCapability(db, 'attachments', id, actorId, 'delete');
    await db.runAsync('UPDATE attachments SET is_deleted = 1, updated_at = ? WHERE id = ?', [
      nowIsoUtc(),
      id,
    ]);
  }

  async updateAttachment(input: UpdateAttachmentInput): Promise<Attachment> {
    const db = await this.getDb();
    const existing = await db.getFirstAsync<Attachment>(
      'SELECT * FROM attachments WHERE id = ? LIMIT 1',
      [input.id]
    );
    if (!existing) throw new Error('Vault item not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), existing);
    await this.assertRowCapability(db, input.actorId, existing, 'edit');
    await this.assertRefsInWorkspace(db, existing.household_id, [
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
    await db.runAsync(
      `UPDATE attachments
       SET title = ?, attachment_type = ?, linked_entity_type = ?, linked_entity_id = ?,
           file_name = ?, mime_type = ?, local_file_uri = ?, provider = ?,
           policy_number = ?, notes = ?, expiry_date = ?, visibility = ?, updated_at = ?
       WHERE id = ?`,
      [
        updated.title, updated.attachment_type, updated.linked_entity_type,
        updated.linked_entity_id, updated.file_name, updated.mime_type,
        updated.local_file_uri, updated.provider, updated.policy_number,
        updated.notes, updated.expiry_date ?? null, updated.visibility,
        updated.updated_at, updated.id,
      ]
    );
    return updated;
  }

  async restoreAttachment(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdCapability(db, 'attachments', id, actorId, 'edit');
    await db.runAsync('UPDATE attachments SET is_deleted = 0, updated_at = ? WHERE id = ?', [
      nowIsoUtc(),
      id,
    ]);
  }


  async createBudget(input: CreateBudgetInput): Promise<CategoryBudget> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId, 'manage_budgets_goals');
    const [allMembers, allBudgets, allCategories] = await Promise.all([
      this.getMembers(db),
      db.getAllAsync<CategoryBudget>('SELECT * FROM category_budgets'),
      db.getAllAsync<Category>('SELECT * FROM categories'),
    ]);
    const error = budgetWriteError(
      allMembers.filter((m) => m.household_id === workspaceId),
      allBudgets.filter((b) => b.household_id === workspaceId),
      allCategories.filter((c) => c.household_id === workspaceId),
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
    await db.runAsync(
      `INSERT INTO category_budgets (
        id, household_id, created_by, updated_at, is_deleted, visibility,
        category_id, member_id, monthly_amount, rollover, is_sample
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id, record.household_id, record.created_by, record.updated_at,
        record.is_deleted, record.visibility, record.category_id,
        record.member_id, record.monthly_amount, record.rollover, record.is_sample,
      ]
    );
    return record;
  }

  async updateBudget(input: UpdateBudgetInput): Promise<CategoryBudget> {
    const db = await this.getDb();
    const existing = await db.getFirstAsync<CategoryBudget>(
      'SELECT * FROM category_budgets WHERE id = ? LIMIT 1',
      [input.id]
    );
    if (!existing) throw new Error('Budget not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), existing);
    await this.assertCanAuthor(db, input.actorId, input.actorId, 'manage_budgets_goals');
    const existingScoped = scopedRecordWriteError(
      await this.getMembers(db), input.actorId, existing.member_id, 'budgets'
    );
    if (existingScoped) throw new Error(existingScoped);
    const [members, budgets, categories] = await Promise.all([
      this.getMembers(db),
      db.getAllAsync<CategoryBudget>('SELECT * FROM category_budgets'),
      db.getAllAsync<Category>('SELECT * FROM categories'),
    ]);
    const error = budgetWriteError(members, budgets, categories, {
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
    await db.runAsync(
      `UPDATE category_budgets
       SET category_id = ?, member_id = ?, monthly_amount = ?, rollover = ?,
           visibility = ?, updated_at = ?
       WHERE id = ?`,
      [
        updated.category_id, updated.member_id, updated.monthly_amount,
        updated.rollover, updated.visibility, updated.updated_at, updated.id,
      ]
    );
    return updated;
  }

  async softDeleteBudget(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertScopedRowId(db, 'category_budgets', id, actorId, 'budgets');
    await db.runAsync('UPDATE category_budgets SET is_deleted = 1, updated_at = ? WHERE id = ?', [
      nowIsoUtc(),
      id,
    ]);
  }

  async restoreBudget(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertScopedRowId(db, 'category_budgets', id, actorId, 'budgets');
    const existing = await db.getFirstAsync<CategoryBudget>(
      'SELECT * FROM category_budgets WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) return;
    const restored = applyBudgetRestore(existing, nowIsoUtc());
    await db.runAsync(
      'UPDATE category_budgets SET is_deleted = 0, updated_at = ? WHERE id = ?',
      [restored.updated_at, id]
    );
  }

  async createTemplate(input: TemplateInput): Promise<RecurringTemplate> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId);
    await this.assertRefsInWorkspace(db, workspaceId, [
      { table: 'accounts', id: input.account_id, label: 'account' },
      { table: 'categories', id: input.category_id, label: 'category' },
    ]);
    const record: RecurringTemplate = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by, visibility: input.visibility ?? 'shared' }),
      account_id: input.account_id, category_id: input.category_id, type: input.type,
      amount: Math.abs(input.amount), title: input.title.trim(), notes: input.notes?.trim() || null,
      tags: normalizeTags(input.tags ?? []), frequency: input.frequency,
      next_due_date: input.next_due_date, last_confirmed_at: null, is_sample: 0,
    };
    await db.runAsync(
      `INSERT INTO recurring_templates (id, household_id, created_by, updated_at, is_deleted, visibility,
        account_id, category_id, type, amount, title, notes, tags, frequency, next_due_date, last_confirmed_at, is_sample)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [record.id, record.household_id, record.created_by, record.updated_at, record.is_deleted, record.visibility,
       record.account_id, record.category_id, record.type, record.amount, record.title, record.notes,
       JSON.stringify(record.tags), record.frequency, record.next_due_date, record.last_confirmed_at, record.is_sample]
    );
    return record;
  }
  async updateTemplate(id: string, input: TemplateInput): Promise<RecurringTemplate> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId);
    const row = await db.getFirstAsync<TemplateRow>('SELECT * FROM recurring_templates WHERE id = ? LIMIT 1', [id]);
    if (!row) throw new Error('Template not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), row);
    await this.assertRowCapability(db, input.actorId ?? input.created_by, row, 'edit');
    await this.assertRefsInWorkspace(db, workspaceId, [
      { table: 'accounts', id: input.account_id, label: 'account' },
      { table: 'categories', id: input.category_id, label: 'category' },
    ]);
    const updated: RecurringTemplate = { ...decodeTemplate(row),
      account_id: input.account_id, category_id: input.category_id, type: input.type,
      amount: Math.abs(input.amount), title: input.title.trim(), notes: input.notes?.trim() || null,
      tags: normalizeTags(input.tags ?? []), frequency: input.frequency, next_due_date: input.next_due_date,
      visibility: input.visibility ?? row.visibility, updated_at: nowIsoUtc() };
    await db.runAsync(
      `UPDATE recurring_templates SET account_id=?, category_id=?, type=?, amount=?, title=?, notes=?, tags=?,
        frequency=?, next_due_date=?, visibility=?, updated_at=? WHERE id=?`,
      [updated.account_id, updated.category_id, updated.type, updated.amount, updated.title, updated.notes,
       JSON.stringify(updated.tags), updated.frequency, updated.next_due_date, updated.visibility, updated.updated_at, id]
    );
    return updated;
  }
  async softDeleteTemplate(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdCapability(db, 'recurring_templates', id, actorId, 'delete'); await this.assertCanAuthor(db, actorId);
    await db.runAsync('UPDATE recurring_templates SET is_deleted=1, updated_at=? WHERE id=?', [nowIsoUtc(), id]);
  }
  async restoreTemplate(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdCapability(db, 'recurring_templates', id, actorId, 'edit'); await this.assertCanAuthor(db, actorId);
    await db.runAsync('UPDATE recurring_templates SET is_deleted=0, updated_at=? WHERE id=?', [nowIsoUtc(), id]);
  }
  async confirmTemplate(id: string, actorId: MemberId, todayIso: string): Promise<Transaction> {
    const db = await this.getDb(); await this.assertCanAuthor(db, actorId);
    const row = await db.getFirstAsync<TemplateRow>('SELECT * FROM recurring_templates WHERE id=? AND is_deleted=0 LIMIT 1', [id]);
    if (!row) throw new Error('Template not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), row);
    await this.assertRowCapability(db, actorId, row, 'edit');
    const t = decodeTemplate(row);
    const tx = await this.createTransaction({
      account_id: t.account_id, category_id: t.category_id, type: t.type, amount: t.amount,
      occurred_at: t.next_due_date, title: t.title, notes: t.notes, tags: t.tags,
      created_by: t.created_by, actorId, visibility: t.visibility,
    });
    await db.runAsync('UPDATE recurring_templates SET last_confirmed_at=?, next_due_date=?, updated_at=? WHERE id=?',
      [todayIso, nextTemplateDue(t, todayIso), nowIsoUtc(), id]);
    return tx;
  }
  async skipTemplate(id: string, actorId: MemberId, todayIso: string): Promise<void> {
    const db = await this.getDb(); await this.assertCanAuthor(db, actorId);
    const row = await db.getFirstAsync<TemplateRow>('SELECT * FROM recurring_templates WHERE id=? AND is_deleted=0 LIMIT 1', [id]);
    if (!row) throw new Error('Template not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), row);
    await this.assertRowCapability(db, actorId, row, 'edit');
    await db.runAsync('UPDATE recurring_templates SET next_due_date=?, updated_at=? WHERE id=?',
      [nextTemplateDue(decodeTemplate(row), todayIso), nowIsoUtc(), id]);
  }

  async createGoal(input: GoalInput): Promise<SavingsGoal> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId, 'manage_budgets_goals');
    const error = goalWriteError(await this.getMembers(db), input.actorId ?? input.created_by, input);
    if (error) throw new Error(error);
    const record: SavingsGoal = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by,
        visibility: input.member_id === null ? 'shared' : 'private' }),
      name: input.name.trim(), icon: input.icon ?? 'flag-outline',
      target_amount: Math.abs(input.target_amount), target_date: input.target_date ?? null,
      member_id: input.member_id, status: 'active', started_at: todayIsoDate(),
      completed_at: null, notes: input.notes?.trim() || null, is_sample: 0,
    };
    await db.runAsync(
      `INSERT INTO savings_goals (id, household_id, created_by, updated_at, is_deleted, visibility,
        name, icon, target_amount, target_date, member_id, status, started_at, completed_at, notes, is_sample)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [record.id, record.household_id, record.created_by, record.updated_at, record.is_deleted,
       record.visibility, record.name, record.icon, record.target_amount, record.target_date,
       record.member_id, record.status, record.started_at, record.completed_at, record.notes, record.is_sample]);
    return record;
  }
  async updateGoal(input: UpdateGoalInput): Promise<SavingsGoal> {
    const db = await this.getDb();
    const existing = await db.getFirstAsync<SavingsGoal>('SELECT * FROM savings_goals WHERE id = ? LIMIT 1', [input.id]);
    if (!existing) throw new Error('Goal not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), existing);
    await this.assertCanAuthor(db, input.created_by, input.actorId, 'manage_budgets_goals');
    const error = goalWriteError(await this.getMembers(db), input.actorId ?? input.created_by,
      { ...input, member_id: existing.member_id });
    if (error) throw new Error(error);
    const status = input.status ?? existing.status;
    const updated: SavingsGoal = { ...existing,
      name: input.name.trim(), icon: input.icon ?? existing.icon,
      target_amount: Math.abs(input.target_amount), target_date: input.target_date ?? null,
      status, completed_at: status === 'completed' ? (existing.completed_at ?? todayIsoDate()) : null,
      notes: input.notes?.trim() || null, updated_at: nowIsoUtc() };
    await db.runAsync(
      `UPDATE savings_goals SET name=?, icon=?, target_amount=?, target_date=?, status=?,
        completed_at=?, notes=?, updated_at=? WHERE id=?`,
      [updated.name, updated.icon, updated.target_amount, updated.target_date, updated.status,
       updated.completed_at, updated.notes, updated.updated_at, updated.id]);
    return updated;
  }
  async softDeleteGoal(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertScopedRowId(db, 'savings_goals', id, actorId, 'goals');
    await db.runAsync('UPDATE savings_goals SET is_deleted=1, updated_at=? WHERE id=?', [nowIsoUtc(), id]);
  }
  async restoreGoal(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertScopedRowId(db, 'savings_goals', id, actorId, 'goals');
    await db.runAsync('UPDATE savings_goals SET is_deleted=0, updated_at=? WHERE id=?', [nowIsoUtc(), id]);
  }
  async addContribution(input: ContributionInput): Promise<GoalContribution> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId, 'manage_budgets_goals');
    const goal = await db.getFirstAsync<SavingsGoal>(
      'SELECT * FROM savings_goals WHERE id=? AND is_deleted=0 LIMIT 1', [input.goal_id]);
    if (!goal) throw new Error('Goal not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), goal);
    await this.assertRefsInWorkspace(db, workspaceId, [
      { table: 'transactions', id: input.transaction_id, label: 'entry' },
    ]);
    const error = scopedWriteError(await this.getMembers(db), input.actorId ?? input.created_by, goal.member_id, 'goals');
    if (error) throw new Error(error);
    if (!input.amount) throw new Error('Enter an amount above 0.');
    const record: GoalContribution = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by, visibility: goal.visibility }),
      goal_id: goal.id, amount: input.amount, occurred_at: input.occurred_at,
      note: input.note?.trim() || null, transaction_id: input.transaction_id ?? null, is_sample: 0,
    };
    await db.runAsync(
      `INSERT INTO goal_contributions (id, household_id, created_by, updated_at, is_deleted, visibility,
        goal_id, amount, occurred_at, note, transaction_id, is_sample)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [record.id, record.household_id, record.created_by, record.updated_at, record.is_deleted,
       record.visibility, record.goal_id, record.amount, record.occurred_at, record.note,
       record.transaction_id, record.is_sample]);
    return record;
  }
  async softDeleteContribution(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdWritable(db, 'goal_contributions', id);
    await this.assertCanAuthor(db, actorId, actorId, 'manage_budgets_goals');
    const contributionGoal = await db.getFirstAsync<{ member_id: MemberId | null }>(
      'SELECT g.member_id AS member_id FROM goal_contributions c LEFT JOIN savings_goals g ON g.id = c.goal_id WHERE c.id = ? LIMIT 1',
      [id]
    );
    const contributionScoped = scopedRecordWriteError(
      await this.getMembers(db), actorId, contributionGoal?.member_id ?? null, 'goals'
    );
    if (contributionScoped) throw new Error(contributionScoped);
    await db.runAsync('UPDATE goal_contributions SET is_deleted=1, updated_at=? WHERE id=?', [nowIsoUtc(), id]);
  }
  async restoreContribution(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertRowIdWritable(db, 'goal_contributions', id);
    await this.assertCanAuthor(db, actorId, actorId, 'manage_budgets_goals');
    const contributionGoal = await db.getFirstAsync<{ member_id: MemberId | null }>(
      'SELECT g.member_id AS member_id FROM goal_contributions c LEFT JOIN savings_goals g ON g.id = c.goal_id WHERE c.id = ? LIMIT 1',
      [id]
    );
    const contributionScoped = scopedRecordWriteError(
      await this.getMembers(db), actorId, contributionGoal?.member_id ?? null, 'goals'
    );
    if (contributionScoped) throw new Error(contributionScoped);
    await db.runAsync('UPDATE goal_contributions SET is_deleted=0, updated_at=? WHERE id=?', [nowIsoUtc(), id]);
  }
  async createWealthItem(input: WealthInput): Promise<WealthItem> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId, 'manage_budgets_goals');
    const error = wealthWriteError(await this.getMembers(db), input.actorId ?? input.created_by, input);
    if (error) throw new Error(error);
    const record: WealthItem = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by,
        visibility: input.member_id === null ? 'shared' : 'private' }),
      name: input.name.trim(), kind: input.kind, category: input.category,
      member_id: input.member_id, value: Math.abs(input.value),
      as_of_date: input.as_of_date, notes: input.notes?.trim() || null, is_sample: 0,
    };
    await db.runAsync(
      `INSERT INTO wealth_items (id, household_id, created_by, updated_at, is_deleted, visibility,
        name, kind, category, member_id, value, as_of_date, notes, is_sample)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [record.id, record.household_id, record.created_by, record.updated_at, record.is_deleted,
       record.visibility, record.name, record.kind, record.category, record.member_id,
       record.value, record.as_of_date, record.notes, record.is_sample]);
    return record;
  }
  async updateWealthItem(id: string, input: WealthInput): Promise<WealthItem> {
    const db = await this.getDb();
    const existing = await db.getFirstAsync<WealthItem>('SELECT * FROM wealth_items WHERE id = ? LIMIT 1', [id]);
    if (!existing) throw new Error('Entry not found.');
    this.assertRowWritableSync(await this.activeWorkspace(db), existing);
    await this.assertCanAuthor(db, input.created_by, input.actorId, 'manage_budgets_goals');
    const error = wealthWriteError(await this.getMembers(db), input.actorId ?? input.created_by,
      { ...input, member_id: existing.member_id });
    if (error) throw new Error(error);
    const updated: WealthItem = { ...existing,
      name: input.name.trim(), kind: input.kind, category: input.category,
      value: Math.abs(input.value), as_of_date: input.as_of_date,
      notes: input.notes?.trim() || null, updated_at: nowIsoUtc() };
    await db.runAsync(
      `UPDATE wealth_items SET name=?, kind=?, category=?, value=?, as_of_date=?, notes=?, updated_at=? WHERE id=?`,
      [updated.name, updated.kind, updated.category, updated.value, updated.as_of_date,
       updated.notes, updated.updated_at, updated.id]);
    return updated;
  }
  async softDeleteWealthItem(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertScopedRowId(db, 'wealth_items', id, actorId, 'net-worth entries');
    await db.runAsync('UPDATE wealth_items SET is_deleted=1, updated_at=? WHERE id=?', [nowIsoUtc(), id]);
  }
  async restoreWealthItem(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertScopedRowId(db, 'wealth_items', id, actorId, 'net-worth entries');
    await db.runAsync('UPDATE wealth_items SET is_deleted=0, updated_at=? WHERE id=?', [nowIsoUtc(), id]);
  }
  async saveNetWorthSnapshot(input: SnapshotInput): Promise<NetWorthSnapshot> {
    const db = await this.getDb();
    const workspaceId = await this.assertCanAuthor(db, input.created_by, input.actorId, 'manage_budgets_goals');
    const error = scopedWriteError(await this.getMembers(db), input.actorId ?? input.created_by, input.member_id, 'snapshots');
    if (error) throw new Error(error);
    const record: NetWorthSnapshot = {
      ...createSyncMetadata({ id: generateId(), household_id: workspaceId, created_by: input.created_by,
        visibility: input.member_id === null ? 'shared' : 'private' }),
      member_id: input.member_id, snapshot_date: input.snapshot_date,
      assets_total: input.assets_total, liabilities_total: input.liabilities_total,
      net_worth: input.assets_total - input.liabilities_total,
      breakdown: input.breakdown, is_sample: 0,
    };
    await db.runAsync(
      `INSERT INTO net_worth_snapshots (id, household_id, created_by, updated_at, is_deleted, visibility,
        member_id, snapshot_date, assets_total, liabilities_total, net_worth, breakdown, is_sample)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [record.id, record.household_id, record.created_by, record.updated_at, record.is_deleted,
       record.visibility, record.member_id, record.snapshot_date, record.assets_total,
       record.liabilities_total, record.net_worth, JSON.stringify(record.breakdown), record.is_sample]);
    return record;
  }
  async softDeleteSnapshot(id: string, actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertScopedRowId(db, 'net_worth_snapshots', id, actorId, 'snapshots');
    await db.runAsync('UPDATE net_worth_snapshots SET is_deleted=1, updated_at=? WHERE id=?', [nowIsoUtc(), id]);
  }

  private async loadSampleDataInternal(db: SQLite.SQLiteDatabase): Promise<void> {
    await this.ensureBaseCatalog(db);
    const workspace = await this.activeWorkspace(db);
    if (!workspace) throw new Error('No workspace is open.');
    const archived = archivedWorkspaceWriteError(workspace);
    if (archived) throw new Error(archived);
    const members = await this.getMembers(db);
    const owner = members.find(
      (m) => m.household_id === workspace.id && m.is_deleted === 0 &&
        m.status === 'active' && m.role === 'owner'
    );
    if (!owner) throw new Error('This workspace has no owner.');
    // Sample rows reference the household category template for this workspace.
    for (const c of buildWorkspaceCategories('household', workspace.id, owner.id)) {
      await db.runAsync(
        `INSERT OR IGNORE INTO categories (
          id, household_id, created_by, updated_at, is_deleted, visibility,
          name, parent_id, kind, icon, color, is_sample
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [c.id, c.household_id, c.created_by, c.updated_at, c.is_deleted,
         c.visibility, c.name, c.parent_id, c.kind, c.icon, c.color, c.is_sample]
      );
    }
    // Demo entries need a second member in THIS workspace.
    let second = members.find(
      (m) => m.household_id === workspace.id && m.is_deleted === 0 &&
        m.status === 'active' && m.role !== 'owner'
    );
    if (!second) {
      second = buildSampleSecondMember(nowIsoUtc(), workspace.id, owner.id);
      await db.runAsync(
        `INSERT INTO household_members (
          id, household_id, created_by, updated_at, is_deleted, visibility,
          display_name, member_label, person_id, is_placeholder, role, status, color, joined_at, auth_user_id, submits_to_member_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET is_deleted = 0, status = 'active'`,
        [
          second.id, second.household_id, second.created_by, second.updated_at,
          second.is_deleted, second.visibility, second.display_name, second.member_label, second.person_id, second.is_placeholder, second.role,
          second.status, second.color, second.joined_at, second.auth_user_id, second.submits_to_member_id ?? null,
        ]
      );
    }
    const sample = buildSampleData(new Date(), second.id, workspace.id, owner.id);

    await db.withExclusiveTransactionAsync(async (txn) => {
      for (const a of sample.accounts) {
        await txn.runAsync(
          `INSERT OR IGNORE INTO accounts (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            name, type, institution, opening_balance, last4, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            a.id, a.household_id, a.created_by, a.updated_at, a.is_deleted, a.visibility,
            a.name, a.type, a.institution, a.opening_balance, a.last4, a.is_sample,
          ]
        );
      }
      for (const r of sample.recurring_renewals) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO recurring_renewals (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            title, category_id, account_id, amount, frequency, next_due_date,
            auto_debit, provider, policy_number, notes, last_paid_at, reminders_enabled, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            r.id,
            r.household_id,
            r.created_by,
            r.updated_at,
            r.is_deleted,
            r.visibility,
            r.title,
            r.category_id,
            r.account_id,
            r.amount,
            r.frequency,
            r.next_due_date,
            r.auto_debit,
            r.provider,
            r.policy_number,
            r.notes,
            r.last_paid_at,
            r.reminders_enabled ?? 1,
            r.is_sample,
          ]
        );
      }

      for (const tx of sample.transactions) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO transactions (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            account_id, category_id, type, amount, occurred_at, title, notes,
            trip_tag, renewal_id, tags, split_lines, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            tx.id,
            tx.household_id,
            tx.created_by,
            tx.updated_at,
            tx.is_deleted,
            tx.visibility,
            tx.account_id,
            tx.category_id,
            tx.type,
            tx.amount,
            tx.occurred_at,
            tx.title,
            tx.notes,
            tx.trip_tag,
            tx.renewal_id,
            JSON.stringify(tx.tags ?? []),
            JSON.stringify(tx.split_lines ?? []),
            tx.is_sample,
          ]
        );
      }

      for (const att of sample.attachments) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO attachments (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            title, attachment_type, linked_entity_type, linked_entity_id,
            file_name, mime_type, local_file_uri, provider, policy_number, notes, expiry_date, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            att.id,
            att.household_id,
            att.created_by,
            att.updated_at,
            att.is_deleted,
            att.visibility,
            att.title,
            att.attachment_type,
            att.linked_entity_type,
            att.linked_entity_id,
            att.file_name,
            att.mime_type,
            att.local_file_uri,
            att.provider,
            att.policy_number,
            att.notes,
            att.expiry_date ?? null,
            att.is_sample,
          ]
        );
      }

      for (const b of sample.category_budgets) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO category_budgets (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            category_id, member_id, monthly_amount, rollover, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            b.id, b.household_id, b.created_by, b.updated_at, b.is_deleted,
            b.visibility, b.category_id, b.member_id, b.monthly_amount,
            b.rollover, b.is_sample,
          ]
        );
      }
      for (const tpl of sample.recurring_templates ?? []) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO recurring_templates (id, household_id, created_by, updated_at, is_deleted, visibility,
            account_id, category_id, type, amount, title, notes, tags, frequency, next_due_date, last_confirmed_at, is_sample)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [tpl.id, tpl.household_id, tpl.created_by, tpl.updated_at, tpl.is_deleted, tpl.visibility,
           tpl.account_id, tpl.category_id, tpl.type, tpl.amount, tpl.title, tpl.notes,
           JSON.stringify(tpl.tags ?? []), tpl.frequency, tpl.next_due_date, tpl.last_confirmed_at, tpl.is_sample]
        );
      }
      for (const g of sample.savings_goals ?? []) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO savings_goals (id, household_id, created_by, updated_at, is_deleted, visibility,
            name, icon, target_amount, target_date, member_id, status, started_at, completed_at, notes, is_sample)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [g.id, g.household_id, g.created_by, g.updated_at, g.is_deleted, g.visibility, g.name,
           g.icon, g.target_amount, g.target_date, g.member_id, g.status, g.started_at,
           g.completed_at, g.notes, g.is_sample]);
      }
      for (const c of sample.goal_contributions ?? []) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO goal_contributions (id, household_id, created_by, updated_at, is_deleted, visibility,
            goal_id, amount, occurred_at, note, transaction_id, is_sample)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [c.id, c.household_id, c.created_by, c.updated_at, c.is_deleted, c.visibility, c.goal_id,
           c.amount, c.occurred_at, c.note, c.transaction_id, c.is_sample]);
      }
      for (const w of sample.wealth_items ?? []) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO wealth_items (id, household_id, created_by, updated_at, is_deleted, visibility,
            name, kind, category, member_id, value, as_of_date, notes, is_sample)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [w.id, w.household_id, w.created_by, w.updated_at, w.is_deleted, w.visibility, w.name,
           w.kind, w.category, w.member_id, w.value, w.as_of_date, w.notes, w.is_sample]);
      }
    });
  }

  async loadSampleData(actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertCapability(db, actorId, 'manage_sample_data', (await this.activeWorkspace(db))?.id);
    await this.loadSampleDataInternal(db);
    await this.reflagKnownSampleAccounts(db);
  }

  async clearSampleData(actorId: MemberId): Promise<void> {
    const db = await this.getDb();
    await this.assertCapability(db, actorId, 'manage_sample_data', (await this.activeWorkspace(db))?.id);
    const workspace = await this.activeWorkspace(db);
    if (!workspace) throw new Error('No workspace is open.');
    const archived = archivedWorkspaceWriteError(workspace);
    if (archived) throw new Error(archived);
    await db.withExclusiveTransactionAsync(async (txn) => {
      // Purge demo records from the ACTIVE workspace only (#35), incl.
      // sample accounts (F3). A sample account still referenced by a
      // remaining user record is kept, never orphaned.
      for (const table of [
        'category_budgets', 'recurring_templates', 'goal_contributions',
        'savings_goals', 'wealth_items', 'net_worth_snapshots',
        'attachments', 'transactions', 'recurring_renewals',
      ]) {
        await txn.runAsync(
          `DELETE FROM ${table} WHERE is_sample = 1 AND household_id = ?`,
          [workspace.id]
        );
      }
      await txn.runAsync(
        `DELETE FROM accounts WHERE is_sample = 1 AND household_id = ?
         AND id NOT IN (SELECT account_id FROM transactions)
         AND id NOT IN (SELECT account_id FROM recurring_renewals WHERE account_id IS NOT NULL)
         AND id NOT IN (SELECT account_id FROM recurring_templates)`,
        [workspace.id]
      );
    });
  }

  async recordExport(input: { actorId: MemberId; detail: string }): Promise<void> {
    const db = await this.getDb();
    const workspace = await this.activeWorkspace(db);
    if (!workspace) throw new Error('No workspace is open.');
    await this.assertCapability(db, input.actorId, 'export_backup', workspace.id);
    await this.appendAudit(db, {
      workspaceId: workspace.id, actorId: input.actorId,
      action: 'backup_exported', targetType: 'backup', detail: input.detail,
    });
  }

  async importBackup(
    payload: BackupPayload,
    targetWorkspaceId: string | undefined,
    actorId: MemberId
  ): Promise<{ mergedCount: number }> {
    const db = await this.getDb();
    payload = { ...payload, tables: migrateLegacySnapshot(payload.tables).snapshot };
    const current = await this.getSnapshot();
    const target =
      targetWorkspaceId ?? (await this.activeWorkspace(db))?.id ?? DEFAULT_HOUSEHOLD_ID;
    // #36: importing a backup over a workspace is owner/admin only.
    await this.assertCapability(db, actorId, 'import_backup', target);
    const prepared = prepareBackupImportTables({
      payload,
      local: current,
      targetWorkspaceId: target,
    });
    payload = { ...payload, tables: prepared.tables };
    if (payload.scope !== 'all') {
      const archived = archivedWorkspaceWriteError(await this.workspaceById(db, target));
      if (archived) {
        throw new Error(`${archived} Import into an active workspace instead.`);
      }
    }
    let mergedCount = 0;

    const pickWinner = <T extends { id: string; updated_at: string; is_deleted: 0 | 1; household_id: string; created_by: MemberId; visibility: 'shared' | 'private' }>(
      localArr: T[],
      incomingArr: T[]
    ): T[] => {
      const localMap = new Map(localArr.map((row) => [row.id, row]));
      const winners: T[] = [];
      for (const incoming of incomingArr) {
        const existing = localMap.get(incoming.id);
        const winner = existing ? resolveLastWriteWins(existing, incoming) : incoming;
        if (winner === incoming) {
          winners.push(winner);
        }
      }
      return winners;
    };

    const households = pickWinner(current.households, payload.tables.households);
    const members = pickWinner(current.household_members, payload.tables.household_members);
    const accounts = pickWinner(current.accounts, payload.tables.accounts);
    const categories = pickWinner(current.categories, payload.tables.categories);
    const renewals = pickWinner(current.recurring_renewals, payload.tables.recurring_renewals);
    const transactions = pickWinner(current.transactions, payload.tables.transactions);
    const attachments = pickWinner(current.attachments, payload.tables.attachments);
    const budgets = pickWinner(current.category_budgets, payload.tables.category_budgets ?? []);
    const templates = pickWinner(current.recurring_templates, payload.tables.recurring_templates ?? []);
    const goals = pickWinner(current.savings_goals, payload.tables.savings_goals ?? []);
    const contributions = pickWinner(current.goal_contributions, payload.tables.goal_contributions ?? []);
    const wealth = pickWinner(current.wealth_items, payload.tables.wealth_items ?? []);
    const snapshots = pickWinner(current.net_worth_snapshots, payload.tables.net_worth_snapshots ?? []);
    // Append-only (#36): only audit rows we do not already have are added.
    const knownAuditIds = new Set((current.audit_log ?? []).map((r) => r.id));
    const auditRows = mergeAuditLog([], payload.tables.audit_log ?? []).filter(
      (r) => !knownAuditIds.has(r.id)
    );

    const mergedMembers = [
      ...current.household_members.filter((m) => !members.some((w) => w.id === m.id)),
      ...members,
    ];
    const invariant = ownerInvariantError(mergedMembers);
    if (invariant) throw new Error(`Backup import would break a workspace: ${invariant}`);

    await db.withExclusiveTransactionAsync(async (txn) => {
      for (const h of households) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO households (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            name, currency_code, currency_symbol, workspace_type, icon, status, archived_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            h.id, h.household_id, h.created_by, h.updated_at, h.is_deleted, h.visibility,
            h.name, h.currency_code, h.currency_symbol,
            h.workspace_type ?? 'household', h.icon ?? 'home-outline',
            h.status ?? 'active', h.archived_at ?? null,
          ]
        );
        mergedCount += 1;
      }

      for (const m of members) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO household_members (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            display_name, member_label, person_id, is_placeholder, role, status, color, joined_at, auth_user_id, submits_to_member_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            m.id, m.household_id, m.created_by, m.updated_at, m.is_deleted, m.visibility,
            m.display_name, m.member_label ?? '', m.person_id ?? m.id, m.is_placeholder ?? (m.role === 'owner' ? 0 : 1), m.role, m.status, m.color, m.joined_at, m.auth_user_id, m.submits_to_member_id ?? null,
          ]
        );
        mergedCount += 1;
      }

      for (const a of accounts) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO accounts (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            name, type, institution, opening_balance, last4, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            a.id, a.household_id, a.created_by, a.updated_at, a.is_deleted, a.visibility,
            a.name, a.type, a.institution, a.opening_balance, a.last4, a.is_sample ?? 0,
          ]
        );
        mergedCount += 1;
      }

      // Insert parent categories before subcategories to satisfy FK constraints cleanly.
      const sortedCategories = [...categories].sort((a, b) => {
        if (!a.parent_id && b.parent_id) return -1;
        if (a.parent_id && !b.parent_id) return 1;
        return 0;
      });
      for (const c of sortedCategories) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO categories (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            name, parent_id, kind, icon, color, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            c.id, c.household_id, c.created_by, c.updated_at, c.is_deleted, c.visibility,
            c.name, c.parent_id, c.kind, c.icon, c.color, c.is_sample ?? 0,
          ]
        );
        mergedCount += 1;
      }

      for (const r of renewals) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO recurring_renewals (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            title, category_id, account_id, amount, frequency, next_due_date,
            auto_debit, provider, policy_number, notes, last_paid_at, reminders_enabled, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            r.id, r.household_id, r.created_by, r.updated_at, r.is_deleted, r.visibility,
            r.title, r.category_id, r.account_id, r.amount, r.frequency, r.next_due_date,
            r.auto_debit, r.provider, r.policy_number, r.notes, r.last_paid_at, r.reminders_enabled ?? 1, r.is_sample ?? 0,
          ]
        );
        mergedCount += 1;
      }

      for (const tx of transactions) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO transactions (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            account_id, category_id, type, amount, occurred_at, title, notes,
            trip_tag, renewal_id, tags, split_lines, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            tx.id, tx.household_id, tx.created_by, tx.updated_at, tx.is_deleted, tx.visibility,
            tx.account_id, tx.category_id, tx.type, tx.amount, tx.occurred_at, tx.title,
            tx.notes, tx.trip_tag, tx.renewal_id, JSON.stringify(tx.tags ?? []), JSON.stringify(tx.split_lines ?? []), tx.is_sample ?? 0,
          ]
        );
        mergedCount += 1;
      }

      for (const att of attachments) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO attachments (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            title, attachment_type, linked_entity_type, linked_entity_id,
            file_name, mime_type, local_file_uri, provider, policy_number, notes, expiry_date, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            att.id, att.household_id, att.created_by, att.updated_at, att.is_deleted, att.visibility,
            att.title, att.attachment_type, att.linked_entity_type, att.linked_entity_id,
            att.file_name, att.mime_type, att.local_file_uri, att.provider, att.policy_number,
            att.notes, att.expiry_date ?? null, att.is_sample ?? 0,
          ]
        );
        mergedCount += 1;
      }

      for (const b of budgets) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO category_budgets (
            id, household_id, created_by, updated_at, is_deleted, visibility,
            category_id, member_id, monthly_amount, rollover, is_sample
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            b.id, b.household_id, b.created_by, b.updated_at, b.is_deleted,
            b.visibility, b.category_id, b.member_id, b.monthly_amount,
            b.rollover ?? 0, b.is_sample ?? 0,
          ]
        );
        mergedCount += 1;
      }

      for (const tpl of templates) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO recurring_templates (id, household_id, created_by, updated_at, is_deleted, visibility,
            account_id, category_id, type, amount, title, notes, tags, frequency, next_due_date, last_confirmed_at, is_sample)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [tpl.id, tpl.household_id, tpl.created_by, tpl.updated_at, tpl.is_deleted, tpl.visibility,
           tpl.account_id, tpl.category_id, tpl.type, tpl.amount, tpl.title, tpl.notes,
           JSON.stringify(tpl.tags ?? []), tpl.frequency, tpl.next_due_date, tpl.last_confirmed_at, tpl.is_sample ?? 0]
        );
        mergedCount += 1;
      }
      for (const g of goals) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO savings_goals (id, household_id, created_by, updated_at, is_deleted, visibility,
            name, icon, target_amount, target_date, member_id, status, started_at, completed_at, notes, is_sample)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [g.id, g.household_id, g.created_by, g.updated_at, g.is_deleted, g.visibility, g.name,
           g.icon ?? 'flag-outline', g.target_amount, g.target_date ?? null, g.member_id ?? null,
           g.status ?? 'active', g.started_at, g.completed_at ?? null, g.notes ?? null, g.is_sample ?? 0]);
        mergedCount += 1;
      }
      for (const c of contributions) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO goal_contributions (id, household_id, created_by, updated_at, is_deleted, visibility,
            goal_id, amount, occurred_at, note, transaction_id, is_sample)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [c.id, c.household_id, c.created_by, c.updated_at, c.is_deleted, c.visibility, c.goal_id,
           c.amount, c.occurred_at, c.note ?? null, c.transaction_id ?? null, c.is_sample ?? 0]);
        mergedCount += 1;
      }
      for (const w of wealth) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO wealth_items (id, household_id, created_by, updated_at, is_deleted, visibility,
            name, kind, category, member_id, value, as_of_date, notes, is_sample)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [w.id, w.household_id, w.created_by, w.updated_at, w.is_deleted, w.visibility, w.name,
           w.kind, w.category, w.member_id ?? null, w.value, w.as_of_date, w.notes ?? null, w.is_sample ?? 0]);
        mergedCount += 1;
      }
      for (const r of snapshots) {
        await txn.runAsync(
          `INSERT OR REPLACE INTO net_worth_snapshots (id, household_id, created_by, updated_at, is_deleted, visibility,
            member_id, snapshot_date, assets_total, liabilities_total, net_worth, breakdown, is_sample)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [r.id, r.household_id, r.created_by, r.updated_at, r.is_deleted, r.visibility,
           r.member_id ?? null, r.snapshot_date, r.assets_total, r.liabilities_total, r.net_worth,
           JSON.stringify(r.breakdown ?? EMPTY_BREAKDOWN), r.is_sample ?? 0]);
        mergedCount += 1;
      }
      for (const entry of auditRows) {
        await txn.runAsync(
          `INSERT OR IGNORE INTO audit_log (id, household_id, created_by, updated_at, is_deleted, visibility,
            action, target_type, target_id, detail)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [entry.id, entry.household_id, entry.created_by, entry.updated_at, entry.is_deleted,
           entry.visibility, entry.action, entry.target_type, entry.target_id, entry.detail]
        );
        mergedCount += 1;
      }
    });
    await this.appendAudit(db, {
      workspaceId: target, actorId, action: 'backup_imported',
      targetType: 'backup',
      detail: payload.scope === 'all' ? 'all workspaces' : 'one workspace',
    });

    return { mergedCount };
  }
}
