import { SAMPLE_ACCOUNT_SPECS } from '../db/seedData';
import type { Account, DatabaseSnapshot, DevicePreferences } from '../types/domain';

/**
 * UI-4 / D4 onboarding + sample-data migration rules (pure, unit-tested).
 *
 * Fresh install: base catalog only (household, members, categories) — no
 * accounts, no sample rows — and onboarding is shown. Existing install
 * (pre-UI-4 prefs without the onboarding flag, or any real/sample data
 * already present): marked onboarded, never forced through setup, no data
 * touched beyond the safe sample-account reflag below.
 */
export function hasExistingData(
  snapshot: Pick<DatabaseSnapshot, 'accounts' | 'transactions' | 'recurring_renewals' | 'attachments'>
): boolean {
  return (
    snapshot.accounts.length > 0 ||
    snapshot.transactions.length > 0 ||
    snapshot.recurring_renewals.length > 0 ||
    snapshot.attachments.length > 0
  );
}

/**
 * Decides the onboarding flag at initialize() time.
 * `storedPrefs` is the raw persisted prefs object (null on a truly fresh
 * install); the flag key is absent in every pre-UI-4 install.
 */
export function resolveOnboardingFlag(
  storedPrefs: Partial<DevicePreferences> | null,
  snapshot: Pick<DatabaseSnapshot, 'accounts' | 'transactions' | 'recurring_renewals' | 'attachments'>
): boolean {
  if (storedPrefs && typeof storedPrefs.has_completed_onboarding === 'boolean') {
    return storedPrefs.has_completed_onboarding;
  }
  // Pre-UI-4 install: seed was initialised and/or data exists → existing user.
  if (storedPrefs?.has_initialized_seed) return true;
  return hasExistingData(snapshot);
}

/**
 * Provably-sample account: stable seed id AND every seeded field unchanged.
 * A user-created account can never match (different id); a seed account the
 * user renamed/repurposed does not match either and is left alone.
 */
export function isKnownSampleAccount(account: Account): boolean {
  return SAMPLE_ACCOUNT_SPECS.some(
    (spec) =>
      spec.id === account.id &&
      spec.name === account.name &&
      spec.type === account.type &&
      spec.institution === account.institution &&
      spec.opening_balance === account.opening_balance &&
      spec.last4 === account.last4
  );
}

/**
 * Ids of unflagged known sample accounts that are safe to reflag is_sample=1:
 * exact seed identity and no non-sample transaction/renewal references them
 * (so a later Clear Sample Data can never orphan or delete user records).
 */
export function sampleAccountsToReflag(
  snapshot: Pick<DatabaseSnapshot, 'accounts' | 'transactions' | 'recurring_renewals'>
): string[] {
  const referencedByUserData = new Set<string>();
  for (const tx of snapshot.transactions) {
    if (tx.is_sample !== 1) referencedByUserData.add(tx.account_id);
  }
  for (const renewal of snapshot.recurring_renewals) {
    if (renewal.is_sample !== 1 && renewal.account_id) {
      referencedByUserData.add(renewal.account_id);
    }
  }
  return snapshot.accounts
    .filter(
      (a) => a.is_sample !== 1 && isKnownSampleAccount(a) && !referencedByUserData.has(a.id)
    )
    .map((a) => a.id);
}

/**
 * Sample accounts Clear Sample Data may purge: flagged sample and, after the
 * sample rows are gone, referenced by no remaining (non-sample) record.
 */
export function sampleAccountsToPurge(
  snapshot: Pick<DatabaseSnapshot, 'accounts' | 'transactions' | 'recurring_renewals'>
): string[] {
  const referenced = new Set<string>();
  for (const tx of snapshot.transactions) {
    if (tx.is_sample !== 1) referenced.add(tx.account_id);
  }
  for (const renewal of snapshot.recurring_renewals) {
    if (renewal.is_sample !== 1 && renewal.account_id) referenced.add(renewal.account_id);
  }
  return snapshot.accounts
    .filter((a) => a.is_sample === 1 && !referenced.has(a.id))
    .map((a) => a.id);
}
