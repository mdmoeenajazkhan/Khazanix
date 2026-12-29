import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { BASE_IDS } from '../src/db/seedData';
import type { Account, Category, RecurringRenewal, Transaction } from '../src/types/domain';
import {
  computeAccountBalances,
  computeDashboardMetrics,
  computeHomeInsight,
  dueNextRenewals,
  monthlyCashFlowSeries,
  overdueRenewalCount,
  periodRange,
  recentTransactions,
} from '../src/utils/finance';

const meta = {
  household_id: 'local-household',
  created_by: BASE_IDS.memberOwner,
  updated_at: '2026-12-01T00:00:00.000Z',
  is_deleted: 0 as const,
  visibility: 'shared' as const,
};

function tx(partial: Partial<Transaction> & Pick<Transaction, 'id' | 'type' | 'amount' | 'occurred_at'>): Transaction {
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

function account(partial: Partial<Account> & Pick<Account, 'id' | 'type' | 'opening_balance'>): Account {
  return {
    ...meta,
    name: partial.id,
    institution: null,
    last4: null,
    is_sample: 0,
    ...partial,
  };
}

function renewal(
  partial: Partial<RecurringRenewal> & Pick<RecurringRenewal, 'id' | 'next_due_date'>
): RecurringRenewal {
  return {
    ...meta,
    title: partial.id,
    category_id: 'cat-insurance',
    account_id: null,
    amount: 12000,
    frequency: 'annual',
    auto_debit: 0,
    provider: null,
    policy_number: null,
    notes: null,
    last_paid_at: null,
    is_sample: 0,
    ...partial,
  };
}

const categories: Category[] = [
  { ...meta, id: 'cat-travel', name: 'Travel', parent_id: null, kind: 'expense', icon: 'airplane-outline', color: '#111111', is_sample: 0 },
  { ...meta, id: 'cat-flights', name: 'Flights', parent_id: 'cat-travel', kind: 'expense', icon: 'airplane-outline', color: '#222222', is_sample: 0 },
  { ...meta, id: 'cat-food', name: 'Food', parent_id: null, kind: 'expense', icon: 'restaurant-outline', color: '#333333', is_sample: 0 },
  { ...meta, id: 'cat-salary', name: 'Salary', parent_id: null, kind: 'income', icon: 'cash-outline', color: '#444444', is_sample: 0 },
];

describe('UI-2 periods', () => {
  it('resolves this month and last month across year boundary', () => {
    const jan = new Date(2027, 0, 15);
    assert.deepEqual(periodRange('this_month', jan), {
      start: '2027-01-01',
      end: '2027-01-31',
      label: 'January 2027',
    });
    assert.equal(periodRange('last_month', jan).start, '2026-12-01');
    assert.equal(periodRange('last_month', jan).end, '2026-12-31');
  });

  it('handles February month-end in leap and non-leap years', () => {
    assert.equal(periodRange('this_month', new Date(2028, 1, 10)).end, '2028-02-29');
    assert.equal(periodRange('this_month', new Date(2026, 1, 10)).end, '2026-02-28');
  });

  it('resolves Indian FY Apr–Mar at both boundaries', () => {
    const mar31 = periodRange('this_fy', new Date(2027, 2, 31));
    assert.equal(mar31.start, '2026-04-01');
    assert.equal(mar31.end, '2027-03-31');
    const apr1 = periodRange('this_fy', new Date(2027, 3, 1));
    assert.equal(apr1.start, '2027-04-01');
    assert.equal(apr1.end, '2028-03-31');
    assert.equal(periodRange('this_fy', new Date(2026, 11, 30)).label, 'FY 2026–27');
  });

  it('normalises a reversed custom range', () => {
    const range = periodRange('custom', new Date(2026, 11, 30), {
      start: '2026-12-20',
      end: '2026-12-01',
    });
    assert.equal(range.start, '2026-12-01');
    assert.equal(range.end, '2026-12-20');
  });
});

describe('UI-2 period-scoped metrics', () => {
  const transactions = [
    tx({ id: 'dec-salary', type: 'income', amount: 100000, occurred_at: '2026-12-01', category_id: 'cat-salary' }),
    tx({ id: 'dec-food', type: 'expense', amount: 10000, occurred_at: '2026-12-10' }),
    tx({ id: 'nov-food', type: 'expense', amount: 40000, occurred_at: '2026-11-10' }),
    tx({ id: 'dec-flight', type: 'expense', amount: 30000, occurred_at: '2026-12-15', category_id: 'cat-flights', trip_tag: 'Goa Trip' }),
  ];

  it('scopes totals and breakdown to the selected period', () => {
    const dec = periodRange('this_month', new Date(2026, 11, 30));
    const metrics = computeDashboardMetrics(transactions, [], categories, 'combined', new Date(2026, 11, 30), dec);
    assert.equal(metrics.totalIncome, 100000);
    assert.equal(metrics.totalExpenses, 40000);
    assert.equal(metrics.netCashFlow, 60000);
    const travel = metrics.categoryBreakdown.find((c) => c.categoryId === 'cat-travel');
    assert.equal(travel?.amount, 30000);
    assert.equal(travel?.percentage, 75);
    const breakdownSum = metrics.categoryBreakdown.reduce((sum, c) => sum + c.amount, 0);
    assert.equal(breakdownSum, metrics.totalExpenses);
  });

  it('returns zeros for an empty period', () => {
    const empty = periodRange('custom', new Date(2026, 11, 30), {
      start: '2025-01-01',
      end: '2025-01-31',
    });
    const metrics = computeDashboardMetrics(transactions, [], categories, 'combined', new Date(2026, 11, 30), empty);
    assert.equal(metrics.totalIncome, 0);
    assert.equal(metrics.totalExpenses, 0);
    assert.equal(metrics.netCashFlow, 0);
    assert.deepEqual(metrics.categoryBreakdown, []);
  });

  it('keeps all-time behaviour when no range is passed', () => {
    const metrics = computeDashboardMetrics(transactions, [], categories, 'combined', new Date(2026, 11, 30));
    assert.equal(metrics.totalExpenses, 80000);
  });
});

describe('UI-2 account balances', () => {
  it('reconciles opening + income − expense and shows card amount owed', () => {
    const accounts = [
      account({ id: 'acc-bank', type: 'bank', opening_balance: 185000 }),
      account({ id: 'acc-card', type: 'credit_card', opening_balance: 0 }),
      account({ id: 'acc-gone', type: 'cash', opening_balance: 500, is_deleted: 1 }),
    ];
    const transactions = [
      tx({ id: 'salary', type: 'income', amount: 200000, occurred_at: '2026-12-01', account_id: 'acc-bank' }),
      tx({ id: 'rent', type: 'expense', amount: 35000, occurred_at: '2026-12-05', account_id: 'acc-bank' }),
      tx({ id: 'card-spend', type: 'expense', amount: 24150, occurred_at: '2026-12-06', account_id: 'acc-card' }),
      tx({ id: 'deleted', type: 'expense', amount: 9999, occurred_at: '2026-12-06', account_id: 'acc-bank', is_deleted: 1 }),
    ];
    const balances = computeAccountBalances(accounts, transactions);
    assert.equal(balances.length, 2);
    assert.equal(balances[0].balance, 350000);
    assert.equal(balances[0].amountOwed, 0);
    assert.equal(balances[1].balance, -24150);
    assert.equal(balances[1].isCreditCard, true);
    assert.equal(balances[1].amountOwed, 24150);
  });
});

describe('UI-2 insight, cash flow, due next, recent', () => {
  const transactions = [
    tx({ id: 'a', type: 'expense', amount: 30000, occurred_at: '2026-12-15', category_id: 'cat-flights', trip_tag: 'Goa Trip' }),
    tx({ id: 'b', type: 'expense', amount: 10000, occurred_at: '2026-12-10', trip_tag: 'Goa Trip' }),
    tx({ id: 'c', type: 'expense', amount: 5000, occurred_at: '2026-11-10' }),
    tx({ id: 'd', type: 'income', amount: 100000, occurred_at: '2026-12-01', category_id: 'cat-salary' }),
    tx({ id: 'e', type: 'expense', amount: 7000, occurred_at: '2026-07-20' }),
  ];

  it('finds top category share and top trip for the period', () => {
    const dec = periodRange('this_month', new Date(2026, 11, 30));
    const insight = computeHomeInsight(transactions, categories, 'combined', dec);
    assert.equal(insight.topCategory?.name, 'Travel');
    assert.equal(insight.topCategory?.percentage, 75);
    assert.deepEqual(insight.topTrip, { tag: 'Goa Trip', amount: 40000 });
  });

  it('returns null insight for an empty period', () => {
    const empty = periodRange('custom', new Date(2026, 11, 30), { start: '2025-01-01', end: '2025-01-31' });
    assert.deepEqual(computeHomeInsight(transactions, categories, 'combined', empty), {
      topCategory: null,
      topTrip: null,
    });
  });

  it('buckets six months of income vs expense ending at the reference month', () => {
    const series = monthlyCashFlowSeries(transactions, 'combined', 6, new Date(2026, 11, 30));
    assert.equal(series.length, 6);
    assert.equal(series[0].monthKey, '2026-07');
    assert.equal(series[0].expenses, 7000);
    assert.equal(series[5].monthKey, '2026-12');
    assert.equal(series[5].income, 100000);
    assert.equal(series[5].expenses, 40000);
    assert.equal(series[4].expenses, 5000);
  });

  it('orders due-next soonest first with overdue included, and counts overdue', () => {
    const ref = new Date(2026, 11, 30);
    const renewals = [
      renewal({ id: 'later', next_due_date: '2027-02-15' }),
      renewal({ id: 'overdue', next_due_date: '2026-12-20' }),
      renewal({ id: 'soon', next_due_date: '2027-01-05' }),
      renewal({ id: 'far', next_due_date: '2027-06-01' }),
      renewal({ id: 'deleted-overdue', next_due_date: '2026-12-01', is_deleted: 1 }),
    ];
    assert.deepEqual(
      dueNextRenewals(renewals, 'combined', 60, ref).map((r) => r.id),
      ['overdue', 'soon', 'later']
    );
    assert.equal(overdueRenewalCount(renewals, ref), 1);
  });

  it('returns recent entries newest first with limit', () => {
    const recent = recentTransactions(transactions, 'combined', 3);
    assert.deepEqual(recent.map((t) => t.id), ['a', 'b', 'd']);
  });
});
