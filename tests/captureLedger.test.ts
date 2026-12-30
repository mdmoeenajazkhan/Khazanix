import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { BASE_IDS, buildBaseCatalog, buildSampleData, mergeBaseCategories } from '../src/db/seedData';
import type { Account, Category, Transaction } from '../src/types/domain';
import {
  applyTransactionRestore,
  applyTransactionUpdate,
  computeAccountBalances,
  computeDashboardMetrics,
  filterByScope,
  filterLedgerTransactions,
  groupTransactionsByDate,
  isVisibleInScope,
  ledgerDayLabel,
  recentFrequentCategoryIds,
  recentTitleSuggestions,
  resolveTransactionTitle,
} from '../src/utils/finance';

const meta = {
  household_id: 'local-household',
  created_by: BASE_IDS.memberOwner,
  updated_at: '2026-12-01T00:00:00.000Z',
  is_deleted: 0 as const,
  visibility: 'shared' as const,
};

function tx(
  partial: Partial<Transaction> & Pick<Transaction, 'id' | 'type' | 'amount' | 'occurred_at'>
): Transaction {
  return {
    ...meta,
    account_id: 'acc-bank',
    category_id: 'cat-food',
    title: partial.id,
    notes: null,
    trip_tag: null,
    renewal_id: null,
    is_sample: 0,
    ...partial,
  };
}

const categories: Category[] = [
  { ...meta, id: 'cat-food', name: 'Food & Dining', parent_id: null, kind: 'expense', icon: 'restaurant-outline', color: '#D97706', is_sample: 0 },
  { ...meta, id: 'cat-dining', name: 'Dining Out', parent_id: 'cat-food', kind: 'expense', icon: 'restaurant-outline', color: '#D97706', is_sample: 0 },
  { ...meta, id: 'cat-auto', name: 'Auto & Vehicle', parent_id: null, kind: 'expense', icon: 'car-outline', color: '#C98A1B', is_sample: 0 },
  { ...meta, id: 'cat-salary', name: 'Salary', parent_id: null, kind: 'income', icon: 'briefcase-outline', color: '#1F9D66', is_sample: 0 },
];

const accounts: Account[] = [
  { ...meta, id: 'acc-bank', name: 'Bank', type: 'bank', institution: null, opening_balance: 100000, last4: null, is_sample: 0 },
  { ...meta, id: 'acc-card', name: 'Card', type: 'credit_card', institution: null, opening_balance: 0, last4: null, is_sample: 0 },
];

describe('UI-3 private visibility (D2)', () => {
  const rows = [
    tx({ id: 'me-shared', type: 'expense', amount: 100, occurred_at: '2026-12-01' }),
    tx({ id: 'me-private', type: 'expense', amount: 200, occurred_at: '2026-12-01', visibility: 'private' }),
    tx({ id: 'sp-shared', type: 'expense', amount: 400, occurred_at: '2026-12-01', created_by: BASE_IDS.memberSecond }),
    tx({ id: 'sp-private', type: 'expense', amount: 800, occurred_at: '2026-12-01', created_by: BASE_IDS.memberSecond, visibility: 'private' }),
    tx({ id: 'me-deleted-private', type: 'expense', amount: 1600, occurred_at: '2026-12-01', visibility: 'private', is_deleted: 1 }),
  ];

  it('hides both members’ private entries in Combined, shows owner’s in own scope', () => {
    assert.deepEqual(filterByScope(rows, 'combined').map((t) => t.id), ['me-shared', 'sp-shared']);
    assert.deepEqual(filterByScope(rows, BASE_IDS.memberOwner).map((t) => t.id), ['me-shared', 'me-private']);
    assert.deepEqual(filterByScope(rows, BASE_IDS.memberSecond).map((t) => t.id), ['sp-shared', 'sp-private']);
    assert.equal(isVisibleInScope(rows[1], BASE_IDS.memberSecond), false);
    assert.equal(isVisibleInScope(rows[3], 'combined'), false);
  });

  it('seed private anniversary gift is hidden in Combined and spouse scope', () => {
    const sample = buildSampleData(new Date(2026, 11, 30));
    const gift = sample.transactions.find((t) => t.visibility === 'private');
    assert.ok(gift);
    assert.equal(filterByScope(sample.transactions, 'combined').some((t) => t.id === gift.id), false);
    assert.equal(filterByScope(sample.transactions, BASE_IDS.memberSecond).some((t) => t.id === gift.id), false);
    assert.equal(filterByScope(sample.transactions, BASE_IDS.memberOwner).some((t) => t.id === gift.id), true);
  });

  it('metrics and balances respect the same visibility filter', () => {
    const metrics = computeDashboardMetrics(rows, [], categories, 'combined', new Date(2026, 11, 30));
    assert.equal(metrics.totalExpenses, 500);
    const meMetrics = computeDashboardMetrics(rows, [], categories, BASE_IDS.memberOwner, new Date(2026, 11, 30));
    assert.equal(meMetrics.totalExpenses, 300);

    const combined = computeAccountBalances(accounts, rows, 'combined');
    assert.equal(combined[0].balance, 100000 - 500);
    const mine = computeAccountBalances(accounts, rows, BASE_IDS.memberOwner);
    assert.equal(mine[0].balance, 100000 - 300);
    const spouse = computeAccountBalances(accounts, rows, BASE_IDS.memberSecond);
    assert.equal(spouse[0].balance, 100000 - 1200);
  });
});

describe('UI-3 capture helpers', () => {
  const rows = [
    tx({ id: '1', type: 'expense', amount: 100, occurred_at: '2026-12-20', category_id: 'cat-dining', title: 'Cafe' }),
    tx({ id: '2', type: 'expense', amount: 100, occurred_at: '2026-12-25', category_id: 'cat-dining', title: 'Cafe' }),
    tx({ id: '3', type: 'expense', amount: 100, occurred_at: '2026-12-28', category_id: 'cat-auto', title: 'Petrol' }),
    tx({ id: '4', type: 'expense', amount: 100, occurred_at: '2026-12-29', category_id: 'cat-dining', title: 'Dinner', visibility: 'private', created_by: BASE_IDS.memberSecond }),
    tx({ id: '5', type: 'income', amount: 100, occurred_at: '2026-12-29', category_id: 'cat-salary', title: 'Salary Dec' }),
  ];

  it('orders recent/frequent categories by frequency then recency, per member', () => {
    assert.deepEqual(recentFrequentCategoryIds(rows, categories, 'expense', BASE_IDS.memberOwner), ['cat-dining', 'cat-auto']);
    assert.deepEqual(recentFrequentCategoryIds(rows, categories, 'income', BASE_IDS.memberOwner), ['cat-salary']);
    // Another member's private dining habit does not leak into my ordering counts.
    assert.deepEqual(recentFrequentCategoryIds(rows, categories, 'expense', BASE_IDS.memberSecond), ['cat-dining']);
  });

  it('suggests recent distinct titles, filtered by query', () => {
    assert.deepEqual(recentTitleSuggestions(rows, BASE_IDS.memberOwner), ['Salary Dec', 'Petrol', 'Cafe']);
    assert.deepEqual(recentTitleSuggestions(rows, BASE_IDS.memberOwner, 'caf'), ['Cafe']);
    assert.deepEqual(recentTitleSuggestions(rows, BASE_IDS.memberSecond), ['Dinner']);
  });

  it('falls back to the category name when title is empty', () => {
    assert.equal(resolveTransactionTitle('  ', 'Groceries'), 'Groceries');
    assert.equal(resolveTransactionTitle('  Weekly shop ', 'Groceries'), 'Weekly shop');
  });
});

describe('UI-3 ledger grouping and filters', () => {
  const rows = [
    tx({ id: 'a', type: 'expense', amount: 500, occurred_at: '2026-12-30', title: 'Lunch', category_id: 'cat-dining', trip_tag: 'Goa' }),
    tx({ id: 'b', type: 'income', amount: 2000, occurred_at: '2026-12-30', title: 'Refund', category_id: 'cat-salary', updated_at: '2026-12-30T10:00:00.000Z' }),
    tx({ id: 'c', type: 'expense', amount: 300, occurred_at: '2026-12-29', title: 'Petrol', category_id: 'cat-auto', account_id: 'acc-card' }),
    tx({ id: 'd', type: 'expense', amount: 700, occurred_at: '2026-12-25', title: 'Gift', category_id: 'cat-food' }),
  ];

  it('groups by date with day net totals and labels', () => {
    const groups = groupTransactionsByDate(rows, new Date(2026, 11, 30));
    assert.deepEqual(groups.map((g) => g.label), ['Today', 'Yesterday', '25 Dec 2026']);
    assert.equal(groups[0].net, 1500);
    assert.equal(groups[1].net, -300);
    assert.equal(ledgerDayLabel('2026-12-28', new Date(2026, 11, 30)), '28 Dec 2026');
  });

  it('combines search, type, trip, category (root incl. children) and account filters', () => {
    assert.deepEqual(
      filterLedgerTransactions(rows, categories, accounts, { categoryId: 'cat-food' }).map((t) => t.id),
      ['a', 'd']
    );
    assert.deepEqual(
      filterLedgerTransactions(rows, categories, accounts, { type: 'expense', accountId: 'acc-card' }).map((t) => t.id),
      ['c']
    );
    assert.deepEqual(
      filterLedgerTransactions(rows, categories, accounts, { tripTag: 'Goa', search: 'lunch' }).map((t) => t.id),
      ['a']
    );
    assert.deepEqual(
      filterLedgerTransactions(rows, categories, accounts, { search: 'card' }).map((t) => t.id),
      ['c']
    );
  });
});

describe('UI-3 edit/restore metadata rules', () => {
  const existing = tx({
    id: 'tx-1', type: 'expense', amount: 999, occurred_at: '2026-12-01',
    title: 'Old', created_by: BASE_IDS.memberSecond, visibility: 'private', is_sample: 1,
    renewal_id: 'ren-1', updated_at: '2026-12-01T00:00:00.000Z',
  });

  it('edit preserves identity and refreshes updated_at', () => {
    const updated = applyTransactionUpdate(existing, {
      account_id: 'acc-card', category_id: 'cat-auto', type: 'expense', amount: -1200,
      occurred_at: '2026-12-02', title: ' New ', notes: ' ', trip_tag: ' Goa ',
      visibility: 'shared',
    }, '2026-12-30T00:00:00.000Z');
    assert.equal(updated.id, 'tx-1');
    assert.equal(updated.household_id, existing.household_id);
    assert.equal(updated.created_by, BASE_IDS.memberSecond);
    assert.equal(updated.is_deleted, 0);
    assert.equal(updated.is_sample, 1);
    assert.equal(updated.renewal_id, 'ren-1');
    assert.equal(updated.amount, 1200);
    assert.equal(updated.title, 'New');
    assert.equal(updated.notes, null);
    assert.equal(updated.trip_tag, 'Goa');
    assert.equal(updated.updated_at, '2026-12-30T00:00:00.000Z');
  });

  it('restore undeletes with refreshed updated_at, everything else intact', () => {
    const deleted = { ...existing, is_deleted: 1 as const };
    const restored = applyTransactionRestore(deleted, '2026-12-30T01:00:00.000Z');
    assert.equal(restored.is_deleted, 0);
    assert.equal(restored.updated_at, '2026-12-30T01:00:00.000Z');
    assert.equal(restored.title, existing.title);
    assert.equal(restored.visibility, 'private');
  });
});

describe('UI-3 category catalog additions', () => {
  it('adds the §5.11 roots with stable ids, Groceries stays under Home', () => {
    const base = buildBaseCatalog('2026-12-30T00:00:00.000Z');
    const names = base.categories.filter((c) => c.parent_id === null).map((c) => c.name);
    for (const expected of [
      'Food & Dining', 'Shopping', 'EMI & Loans', 'Investments', 'Subscriptions',
      'Education', 'Domestic Help', 'Gifts & Occasions', 'Personal Care', 'Kids & Family',
    ]) {
      assert.ok(names.includes(expected), `missing root ${expected}`);
    }
    const groceries = base.categories.find((c) => c.id === BASE_IDS.catHomeGroceries);
    assert.equal(groceries?.parent_id, BASE_IDS.catHome);
    const sip = base.categories.find((c) => c.id === BASE_IDS.catInvSip);
    assert.equal(sip?.parent_id, BASE_IDS.catInvestments);
    assert.ok(base.categories.every((c) => c.is_sample === 0));
    const ids = base.categories.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  it('merge reaches existing installs idempotently without touching user rows', () => {
    const base = buildBaseCatalog('2026-12-30T00:00:00.000Z').categories;
    const oldInstall = base.filter((c) => !c.id.endsWith('000060') && c.parent_id !== BASE_IDS.catFood);
    const renamed = oldInstall.map((c) =>
      c.id === BASE_IDS.catHome ? { ...c, name: 'My Home' } : c
    );
    const merged = mergeBaseCategories(renamed, base);
    assert.ok(merged.some((c) => c.id === BASE_IDS.catFood));
    assert.equal(merged.find((c) => c.id === BASE_IDS.catHome)?.name, 'My Home');
    assert.equal(mergeBaseCategories(merged, base), merged);
    assert.equal(merged.length, base.length);
  });
});
