import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { repository } from '../db';
import type {
  CreateAccountInput,
  CreateAttachmentInput,
  CreateRenewalInput,
  CreateTransactionInput,
  MarkRenewalPaidOptions,
  UpdateAttachmentInput,
  UpdateRenewalInput,
  UpdateTransactionInput,
} from '../db/repository';
import {
  DEFAULT_HOUSEHOLD_ID,
  type Account,
  type Attachment,
  type BackupPayload,
  type Category,
  type DatabaseSnapshot,
  type DevicePreferences,
  type FilterScope,
  type Household,
  type HouseholdMember,
  type MemberKey,
  type RecurringRenewal,
  type Transaction,
} from '../types/domain';
import { activeRecords } from '../utils/finance';

const EMPTY_SNAPSHOT: DatabaseSnapshot = {
  households: [],
  household_members: [],
  accounts: [],
  categories: [],
  transactions: [],
  recurring_renewals: [],
  attachments: [],
};

const DEFAULT_PREFS: DevicePreferences = {
  last_used_account_id: null,
  active_member_key: 'me',
  biometric_lock_enabled: false,
  has_initialized_seed: false,
  has_completed_onboarding: false,
  theme_preference: 'system',
};

interface AppDataContextValue {
  loading: boolean;
  error: string | null;
  snapshot: DatabaseSnapshot;
  household: Household | null;
  members: HouseholdMember[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  renewals: RecurringRenewal[];
  attachments: Attachment[];
  prefs: DevicePreferences;
  scope: FilterScope;
  setScope: (scope: FilterScope) => void;
  getMemberLabel: (key: MemberKey) => string;
  currencySymbol: string;
  currencyCode: string;
  hasSampleData: boolean;
  refresh: () => Promise<void>;
  updateHousehold: (patch: { name?: string; currency_code?: string; currency_symbol?: string }) => Promise<void>;
  updateMemberName: (memberKey: MemberKey, displayName: string) => Promise<void>;
  updatePreferences: (patch: Partial<DevicePreferences>) => Promise<void>;
  createAccount: (input: CreateAccountInput) => Promise<Account>;
  createTransaction: (input: CreateTransactionInput) => Promise<Transaction>;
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
  loadSampleData: () => Promise<void>;
  clearSampleData: () => Promise<void>;
  importBackup: (payload: BackupPayload) => Promise<{ mergedCount: number }>;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<DatabaseSnapshot>(EMPTY_SNAPSHOT);
  const [prefs, setPrefs] = useState<DevicePreferences>(DEFAULT_PREFS);
  const [scope, setScope] = useState<FilterScope>('combined');

  const refresh = useCallback(async () => {
    const [nextSnapshot, nextPrefs] = await Promise.all([
      repository.getSnapshot(),
      repository.getPreferences(),
    ]);
    setSnapshot(nextSnapshot);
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

  const household = useMemo(
    () => snapshot.households.find((h) => h.id === DEFAULT_HOUSEHOLD_ID) ?? snapshot.households[0] ?? null,
    [snapshot.households]
  );

  // Context lists are all active records; D2 privacy + scope filtering is
  // applied at every surface via filterByScope(scope) — never render these raw.
  const members = useMemo(
    () => activeRecords(snapshot.household_members),
    [snapshot.household_members]
  );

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

  const hasSampleData = useMemo(
    () =>
      accounts.some((a) => a.is_sample === 1) ||
      transactions.some((t) => t.is_sample === 1) ||
      renewals.some((r) => r.is_sample === 1) ||
      attachments.some((a) => a.is_sample === 1),
    [accounts, transactions, renewals, attachments]
  );

  const getMemberLabel = useCallback(
    (key: MemberKey) => {
      const found = members.find((m) => m.member_key === key);
      if (found) return found.display_name;
      return key === 'me' ? 'Me' : 'Spouse';
    },
    [members]
  );

  const value = useMemo<AppDataContextValue>(
    () => ({
      loading,
      error,
      snapshot,
      household,
      members,
      accounts,
      categories,
      transactions,
      renewals,
      attachments,
      prefs,
      scope,
      setScope,
      getMemberLabel,
      currencySymbol: household?.currency_symbol ?? '₹',
      currencyCode: household?.currency_code ?? 'INR',
      hasSampleData,
      refresh,
      updateHousehold: async (patch) => {
        await repository.updateHousehold(patch);
        await refresh();
      },
      updateMemberName: async (memberKey, displayName) => {
        await repository.updateMemberName(memberKey, displayName);
        await refresh();
      },
      updatePreferences: async (patch) => {
        const next = await repository.updatePreferences(patch);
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
      loadSampleData: async () => {
        await repository.loadSampleData();
        await refresh();
      },
      clearSampleData: async () => {
        await repository.clearSampleData();
        await refresh();
      },
      importBackup: async (payload) => {
        const result = await repository.importBackup(payload);
        await refresh();
        return result;
      },
    }),
    [
      loading,
      error,
      snapshot,
      household,
      members,
      accounts,
      categories,
      transactions,
      renewals,
      attachments,
      prefs,
      scope,
      getMemberLabel,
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
