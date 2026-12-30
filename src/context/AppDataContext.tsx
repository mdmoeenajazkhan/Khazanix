import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { repository } from '../db';
import type {
  CreateAccountInput,
  CreateAttachmentInput,
  CreateBudgetInput,
  CreateRenewalInput,
  ContributionInput,
  CreateTransactionInput,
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
} from '../db/repository';
import {
  DEFAULT_HOUSEHOLD_ID,
  DEFAULT_OWNER_MEMBER_ID,
  type Account,
  type Attachment,
  type BackupPayload,
  type Category,
  type CategoryBudget,
  type DatabaseSnapshot,
  type DevicePreferences,
  type FilterScope,
  type GoalContribution,
  type Household,
  type NetWorthSnapshot,
  type SavingsGoal,
  type WealthItem,
  type HouseholdMember,
  type MemberId,
  type MemberRole,
  type RecurringRenewal,
  type RecurringTemplate,
  type Transaction,
  type WorkspaceType,
} from '../types/domain';
import { syncRenewalReminders } from '../services/reminderService';
import { activeRecords } from '../utils/finance';
import {
  activeMembers,
  canManageMembers,
  canWrite,
  memberColorForId,
} from '../utils/members';
import {
  canManageWorkspace,
  isArchivedWorkspace,
  prefsAfterActiveMemberChange,
  resolveActiveWorkspaceId,
  scopeSnapshotToWorkspace,
  shouldShowWorkspaceSwitcher,
  visibleWorkspaces,
} from '../utils/workspaces';

const EMPTY_SNAPSHOT: DatabaseSnapshot = {
  households: [],
  household_members: [],
  accounts: [],
  categories: [],
  transactions: [],
  recurring_renewals: [],
  attachments: [],
  category_budgets: [],
  recurring_templates: [],
  savings_goals: [],
  goal_contributions: [],
  wealth_items: [],
  net_worth_snapshots: [],
};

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

interface AppDataContextValue {
  loading: boolean;
  error: string | null;
  /** Active-workspace-scoped snapshot: the isolation boundary (#35). */
  snapshot: DatabaseSnapshot;
  /** Every workspace on the device (backup export 'all' only). */
  fullSnapshot: DatabaseSnapshot;
  household: Household | null;
  /** All workspaces (incl. archived), oldest first. */
  workspaces: Household[];
  activeWorkspace: Household | null;
  /** False for single-workspace users: switcher stays invisible. */
  showWorkspaceSwitcher: boolean;
  isArchivedWorkspace: boolean;
  canManageWorkspaceActive: boolean;
  switchWorkspace: (id: string) => Promise<void>;
  createWorkspace: (name: string, type: WorkspaceType) => Promise<Household>;
  renameWorkspace: (id: string, name: string) => Promise<void>;
  archiveWorkspace: (id: string) => Promise<void>;
  restoreWorkspace: (id: string) => Promise<void>;
  /** Active members only (removed members keep attribution, no scope). */
  members: HouseholdMember[];
  /** Member holding this device (prefs.active_member_id, owner fallback). */
  activeMember: HouseholdMember | null;
  /** Viewer active member is read-only (local gating, not security). */
  canWriteActive: boolean;
  canManageMembersActive: boolean;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  renewals: RecurringRenewal[];
  attachments: Attachment[];
  budgets: CategoryBudget[];
  templates: RecurringTemplate[];
  goals: SavingsGoal[];
  contributions: GoalContribution[];
  wealthItems: WealthItem[];
  netWorthSnapshots: NetWorthSnapshot[];
  prefs: DevicePreferences;
  scope: FilterScope;
  setScope: (scope: FilterScope) => void;
  getMemberLabel: (id: MemberId) => string;
  getMemberColor: (id: MemberId) => string;
  currencySymbol: string;
  currencyCode: string;
  hasSampleData: boolean;
  refresh: () => Promise<void>;
  updateHousehold: (patch: { name?: string; currency_code?: string; currency_symbol?: string }) => Promise<void>;
  addMember: (
    name: string,
    role: Exclude<MemberRole, 'owner'>,
    options?: { member_label?: string; is_placeholder?: 0 | 1 }
  ) => Promise<HouseholdMember>;
  updateMember: (
    id: MemberId,
    patch: { display_name?: string; role?: MemberRole; member_label?: string; is_placeholder?: 0 | 1 }
  ) => Promise<void>;
  removeMember: (id: MemberId) => Promise<void>;
  updateMemberName: (memberId: MemberId, displayName: string) => Promise<void>;
  updatePreferences: (patch: Partial<DevicePreferences>) => Promise<void>;
  createAccount: (input: CreateAccountInput) => Promise<Account>;
  createTransaction: (input: CreateTransactionInput) => Promise<Transaction>;
  /** Bulk create for CSV import (#17); refreshes once at the end. */
  importTransactions: (inputs: CreateTransactionInput[]) => Promise<Transaction[]>;
  /** Soft-delete a whole import batch (undo, #17); refreshes once. */
  deleteTransactions: (ids: string[]) => Promise<void>;
  updateTransaction: (input: UpdateTransactionInput) => Promise<Transaction>;
  deleteTransaction: (id: string) => Promise<void>;
  restoreTransaction: (id: string) => Promise<void>;
  createRenewal: (input: CreateRenewalInput) => Promise<RecurringRenewal>;
  updateRenewal: (input: UpdateRenewalInput) => Promise<void>;
  markRenewalPaid: (options: MarkRenewalPaidOptions) => Promise<void>;
  deleteRenewal: (id: string) => Promise<void>;
  restoreRenewal: (id: string) => Promise<void>;
  createAttachment: (input: CreateAttachmentInput) => Promise<Attachment>;
  updateAttachment: (input: UpdateAttachmentInput) => Promise<void>;
  deleteAttachment: (id: string) => Promise<void>;
  restoreAttachment: (id: string) => Promise<void>;
  createBudget: (input: CreateBudgetInput) => Promise<CategoryBudget>;
  updateBudget: (input: UpdateBudgetInput) => Promise<void>;
  deleteBudget: (id: string) => Promise<void>;
  restoreBudget: (id: string) => Promise<void>;
  createTemplate: (input: TemplateInput) => Promise<RecurringTemplate>;
  updateTemplate: (id: string, input: TemplateInput) => Promise<void>;
  deleteTemplate: (id: string) => Promise<void>;
  restoreTemplate: (id: string) => Promise<void>;
  confirmTemplate: (id: string) => Promise<Transaction>;
  skipTemplate: (id: string) => Promise<void>;
  createGoal: (input: GoalInput) => Promise<SavingsGoal>;
  updateGoal: (input: UpdateGoalInput) => Promise<void>;
  deleteGoal: (id: string) => Promise<void>;
  restoreGoal: (id: string) => Promise<void>;
  addContribution: (input: ContributionInput) => Promise<GoalContribution>;
  deleteContribution: (id: string) => Promise<void>;
  restoreContribution: (id: string) => Promise<void>;
  createWealthItem: (input: WealthInput) => Promise<WealthItem>;
  updateWealthItem: (id: string, input: WealthInput) => Promise<void>;
  deleteWealthItem: (id: string) => Promise<void>;
  restoreWealthItem: (id: string) => Promise<void>;
  saveNetWorthSnapshot: (input: SnapshotInput) => Promise<NetWorthSnapshot>;
  deleteSnapshot: (id: string) => Promise<void>;
  loadSampleData: () => Promise<void>;
  clearSampleData: () => Promise<void>;
  importBackup: (
    payload: BackupPayload,
    targetWorkspaceId?: string
  ) => Promise<{ mergedCount: number }>;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fullSnapshot, setFullSnapshot] = useState<DatabaseSnapshot>(EMPTY_SNAPSHOT);
  const [prefs, setPrefs] = useState<DevicePreferences>(DEFAULT_PREFS);
  const [rawScope, setScope] = useState<FilterScope>('combined');

  const refresh = useCallback(async () => {
    const [nextSnapshot, nextPrefs] = await Promise.all([
      repository.getSnapshot(),
      repository.getPreferences(),
    ]);
    setFullSnapshot(nextSnapshot);
    setPrefs(nextPrefs);
    setError(null);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await repository.initialize();
        if (!active) return;
        await refresh();
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load local database.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refresh]);

  const workspaces = useMemo(
    () => visibleWorkspaces(fullSnapshot.households),
    [fullSnapshot.households]
  );
  const activeWorkspaceId = resolveActiveWorkspaceId(
    fullSnapshot.households,
    prefs.active_workspace_id
  );
  const household = useMemo(
    () => workspaces.find((h) => h.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId]
  );
  // #35 isolation: everything below reads ONLY the active workspace.
  const snapshot = useMemo(
    () => scopeSnapshotToWorkspace(fullSnapshot, activeWorkspaceId),
    [fullSnapshot, activeWorkspaceId]
  );

  // Context lists are all active records; D2 privacy + scope filtering is
  // applied at every surface via filterByScope(scope) — never render these raw.
  const members = useMemo(
    () => activeMembers(snapshot.household_members),
    [snapshot.household_members]
  );

  const activeMember = useMemo(
    () =>
      members.find((m) => m.id === prefs.active_member_id) ??
      members.find((m) => m.role === 'owner') ??
      members[0] ??
      null,
    [members, prefs.active_member_id]
  );

  // A removed member loses their scope immediately (derived, no effect).
  const scope: FilterScope =
    rawScope === 'combined' || members.some((m) => m.id === rawScope) ? rawScope : 'combined';

  const accounts = useMemo(
    () => activeRecords(snapshot.accounts),
    [snapshot.accounts]
  );

  const categories = useMemo(
    () => activeRecords(snapshot.categories),
    [snapshot.categories]
  );

  const transactions = useMemo(
    () => activeRecords(snapshot.transactions),
    [snapshot.transactions]
  );

  const renewals = useMemo(
    () => activeRecords(snapshot.recurring_renewals),
    [snapshot.recurring_renewals]
  );

  const attachments = useMemo(
    () => activeRecords(snapshot.attachments),
    [snapshot.attachments]
  );

  const budgets = useMemo(
    () => activeRecords(snapshot.category_budgets ?? []),
    [snapshot.category_budgets]
  );
  const templates = useMemo(
    () => activeRecords(snapshot.recurring_templates ?? []),
    [snapshot.recurring_templates]
  );
  const goals = useMemo(() => activeRecords(snapshot.savings_goals ?? []), [snapshot.savings_goals]);
  const contributions = useMemo(
    () => activeRecords(snapshot.goal_contributions ?? []), [snapshot.goal_contributions]);
  const wealthItems = useMemo(() => activeRecords(snapshot.wealth_items ?? []), [snapshot.wealth_items]);
  const netWorthSnapshots = useMemo(
    () => activeRecords(snapshot.net_worth_snapshots ?? []), [snapshot.net_worth_snapshots]);

  // #19: keep local reminder schedules in sync with renewals + the
  // device toggle. Add/edit/mark-paid/delete all refresh the snapshot,
  // so this one effect covers every reschedule case.
  useEffect(() => {
    if (loading) return;
    // Reminders follow the active workspace only (#35); archived
    // workspaces schedule nothing.
    void syncRenewalReminders(
      isArchivedWorkspace(household) ? [] : snapshot.recurring_renewals,
      prefs.reminders_enabled,
      household?.currency_symbol ?? '₹',
      household?.currency_code ?? 'INR'
    );
  }, [loading, snapshot.recurring_renewals, prefs.reminders_enabled, household]);

  const hasSampleData = useMemo(
    () =>
      accounts.some((a) => a.is_sample === 1) ||
      transactions.some((t) => t.is_sample === 1) ||
      renewals.some((r) => r.is_sample === 1) ||
      attachments.some((a) => a.is_sample === 1) ||
      budgets.some((b) => b.is_sample === 1) ||
      templates.some((x) => x.is_sample === 1) ||
      goals.some((x) => x.is_sample === 1) ||
      wealthItems.some((x) => x.is_sample === 1),
    [accounts, transactions, renewals, attachments, budgets, templates, goals, wealthItems]
  );

  const getMemberLabel = useCallback(
    (id: MemberId) => {
      // Removed members stay attributed on their entries.
      const found = snapshot.household_members.find((m) => m.id === id);
      return found ? found.display_name : 'Former member';
    },
    [snapshot.household_members]
  );

  const getMemberColor = useCallback(
    (id: MemberId) => {
      const found = snapshot.household_members.find((m) => m.id === id);
      return found?.color ?? memberColorForId(id);
    },
    [snapshot.household_members]
  );

  const value = useMemo<AppDataContextValue>(
    () => ({
      loading,
      error,
      snapshot,
      fullSnapshot,
      household,
      workspaces,
      activeWorkspace: household,
      showWorkspaceSwitcher: shouldShowWorkspaceSwitcher(fullSnapshot.households),
      isArchivedWorkspace: isArchivedWorkspace(household),
      canManageWorkspaceActive: canManageWorkspace(activeMember?.role),
      switchWorkspace: async (id) => {
        await repository.switchWorkspace(id);
        setScope('combined');
        await refresh();
      },
      createWorkspace: async (name, type) => {
        const workspace = await repository.createWorkspace({
          name,
          type,
          actorId: activeMember?.id ?? prefs.active_member_id,
        });
        setScope('combined');
        await refresh();
        return workspace;
      },
      renameWorkspace: async (id, name) => {
        await repository.renameWorkspace({
          id,
          name,
          actorId:
            fullSnapshot.household_members.find(
              (m) =>
                m.household_id === id &&
                m.person_id === (activeMember?.person_id ?? activeMember?.id) &&
                m.is_deleted === 0
            )?.id ??
            activeMember?.id ??
            prefs.active_member_id,
        });
        await refresh();
      },
      archiveWorkspace: async (id) => {
        await repository.archiveWorkspace({
          id,
          actorId:
            fullSnapshot.household_members.find(
              (m) =>
                m.household_id === id &&
                m.person_id === (activeMember?.person_id ?? activeMember?.id) &&
                m.is_deleted === 0
            )?.id ??
            activeMember?.id ??
            prefs.active_member_id,
        });
        setScope('combined');
        await refresh();
      },
      restoreWorkspace: async (id) => {
        await repository.restoreWorkspace({
          id,
          actorId:
            fullSnapshot.household_members.find(
              (m) =>
                m.household_id === id &&
                m.person_id === (activeMember?.person_id ?? activeMember?.id) &&
                m.is_deleted === 0
            )?.id ??
            activeMember?.id ??
            prefs.active_member_id,
        });
        await refresh();
      },
      members,
      activeMember,
      // Archived workspace = read-only for everyone; viewer = read-only.
      canWriteActive: canWrite(activeMember?.role) && !isArchivedWorkspace(household),
      canManageMembersActive:
        canManageMembers(activeMember?.role) && !isArchivedWorkspace(household),
      accounts,
      categories,
      transactions,
      renewals,
      attachments,
      budgets,
      templates,
      goals,
      contributions,
      wealthItems,
      netWorthSnapshots,
      prefs,
      scope,
      setScope,
      getMemberLabel,
      getMemberColor,
      currencySymbol: household?.currency_symbol ?? '₹',
      currencyCode: household?.currency_code ?? 'INR',
      hasSampleData,
      refresh,
      updateHousehold: async (patch) => {
        await repository.updateHousehold({
          ...patch,
          actorId: activeMember?.id ?? prefs.active_member_id,
        });
        await refresh();
      },
      addMember: async (name, role, options) => {
        const member = await repository.addMember({
          name,
          role,
          member_label: options?.member_label,
          is_placeholder: options?.is_placeholder,
          actorId: activeMember?.id ?? prefs.active_member_id,
        });
        await refresh();
        return member;
      },
      updateMember: async (id, patch) => {
        await repository.updateMember({
          id,
          ...patch,
          actorId: activeMember?.id ?? prefs.active_member_id,
        });
        await refresh();
      },
      removeMember: async (id) => {
        await repository.removeMember({
          id,
          actorId: activeMember?.id ?? prefs.active_member_id,
        });
        await refresh();
      },
      updateMemberName: async (memberId, displayName) => {
        await repository.updateMemberName(memberId, displayName);
        await refresh();
      },
      updatePreferences: async (patch) => {
        const withMember =
          patch.active_member_id && patch.active_member_id !== prefs.active_member_id
            ? prefsAfterActiveMemberChange({ ...prefs, ...patch }, patch.active_member_id)
            : patch;
        const next = await repository.updatePreferences(withMember);
        setPrefs(next);
      },
      createAccount: async (input) => {
        const acc = await repository.createAccount(input);
        await refresh();
        return acc;
      },
      createTransaction: async (input) => {
        const tx = await repository.createTransaction(input);
        await refresh();
        return tx;
      },
      importTransactions: async (inputs) => {
        const created: Transaction[] = [];
        for (const input of inputs) {
          created.push(await repository.createTransaction(input));
        }
        await refresh();
        return created;
      },
      deleteTransactions: async (ids) => {
        for (const id of ids) {
          await repository.softDeleteTransaction(id);
        }
        await refresh();
      },
      updateTransaction: async (input) => {
        const tx = await repository.updateTransaction(input);
        await refresh();
        return tx;
      },
      deleteTransaction: async (id) => {
        await repository.softDeleteTransaction(id);
        await refresh();
      },
      restoreTransaction: async (id) => {
        await repository.restoreTransaction(id);
        await refresh();
      },
      createRenewal: async (input) => {
        const renewal = await repository.createRenewal(input);
        await refresh();
        return renewal;
      },
      markRenewalPaid: async (options) => {
        await repository.markRenewalPaid(options);
        await refresh();
      },
      deleteRenewal: async (id) => {
        await repository.softDeleteRenewal(id);
        await refresh();
      },
      updateRenewal: async (input) => {
        await repository.updateRenewal(input);
        await refresh();
      },
      restoreRenewal: async (id) => {
        await repository.restoreRenewal(id);
        await refresh();
      },
      createAttachment: async (input) => {
        const att = await repository.createAttachment(input);
        await refresh();
        return att;
      },
      deleteAttachment: async (id) => {
        await repository.softDeleteAttachment(id);
        await refresh();
      },
      updateAttachment: async (input) => {
        await repository.updateAttachment(input);
        await refresh();
      },
      restoreAttachment: async (id) => {
        await repository.restoreAttachment(id);
        await refresh();
      },
      createBudget: async (input) => {
        const budget = await repository.createBudget(input);
        await refresh();
        return budget;
      },
      updateBudget: async (input) => {
        await repository.updateBudget(input);
        await refresh();
      },
      deleteBudget: async (id) => {
        await repository.softDeleteBudget(id, activeMember?.id ?? prefs.active_member_id);
        await refresh();
      },
      restoreBudget: async (id) => {
        await repository.restoreBudget(id, activeMember?.id ?? prefs.active_member_id);
        await refresh();
      },
      createTemplate: async (input) => { const x = await repository.createTemplate(input); await refresh(); return x; },
      updateTemplate: async (id, input) => { await repository.updateTemplate(id, input); await refresh(); },
      deleteTemplate: async (id) => { await repository.softDeleteTemplate(id, activeMember?.id ?? prefs.active_member_id); await refresh(); },
      restoreTemplate: async (id) => { await repository.restoreTemplate(id, activeMember?.id ?? prefs.active_member_id); await refresh(); },
      confirmTemplate: async (id) => {
        const { todayIsoDate } = await import('../utils/finance');
        const tx = await repository.confirmTemplate(id, activeMember?.id ?? prefs.active_member_id, todayIsoDate());
        await refresh(); return tx;
      },
      skipTemplate: async (id) => {
        const { todayIsoDate } = await import('../utils/finance');
        await repository.skipTemplate(id, activeMember?.id ?? prefs.active_member_id, todayIsoDate());
        await refresh();
      },
      createGoal: async (input) => { const x = await repository.createGoal(input); await refresh(); return x; },
      updateGoal: async (input) => { await repository.updateGoal(input); await refresh(); },
      deleteGoal: async (id) => { await repository.softDeleteGoal(id, activeMember?.id ?? prefs.active_member_id); await refresh(); },
      restoreGoal: async (id) => { await repository.restoreGoal(id, activeMember?.id ?? prefs.active_member_id); await refresh(); },
      addContribution: async (input) => { const x = await repository.addContribution(input); await refresh(); return x; },
      deleteContribution: async (id) => { await repository.softDeleteContribution(id, activeMember?.id ?? prefs.active_member_id); await refresh(); },
      restoreContribution: async (id) => { await repository.restoreContribution(id, activeMember?.id ?? prefs.active_member_id); await refresh(); },
      createWealthItem: async (input) => { const x = await repository.createWealthItem(input); await refresh(); return x; },
      updateWealthItem: async (id, input) => { await repository.updateWealthItem(id, input); await refresh(); },
      deleteWealthItem: async (id) => { await repository.softDeleteWealthItem(id, activeMember?.id ?? prefs.active_member_id); await refresh(); },
      restoreWealthItem: async (id) => { await repository.restoreWealthItem(id, activeMember?.id ?? prefs.active_member_id); await refresh(); },
      saveNetWorthSnapshot: async (input) => { const x = await repository.saveNetWorthSnapshot(input); await refresh(); return x; },
      deleteSnapshot: async (id) => { await repository.softDeleteSnapshot(id, activeMember?.id ?? prefs.active_member_id); await refresh(); },
      loadSampleData: async () => {
        await repository.loadSampleData();
        await refresh();
      },
      clearSampleData: async () => {
        await repository.clearSampleData();
        await refresh();
      },
      importBackup: async (payload, targetWorkspaceId) => {
        const result = await repository.importBackup(
          payload,
          targetWorkspaceId ?? activeWorkspaceId
        );
        await refresh();
        return result;
      },
    }),
    [
      loading,
      error,
      snapshot,
      fullSnapshot,
      workspaces,
      activeWorkspaceId,
      household,
      members,
      activeMember,
      accounts,
      categories,
      transactions,
      renewals,
      attachments,
      budgets,
      templates,
      goals,
      contributions,
      wealthItems,
      netWorthSnapshots,
      prefs,
      scope,
      getMemberLabel,
      getMemberColor,
      hasSampleData,
      refresh,
    ]
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): AppDataContextValue {
  const ctx = useContext(AppDataContext);
  if (!ctx) {
    throw new Error('useAppData must be used inside AppDataProvider.');
  }
  return ctx;
}
