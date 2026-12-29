import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { BASE_IDS, buildBaseCatalog, buildSampleData } from '../src/db/seedData';
import {
  advanceRenewalDueDate,
  annualEquivalentForRenewal,
  computeDashboardMetrics,
  daysUntilDate,
  filterByScope,
  formatCurrency,
  monthlyReserveForRenewal,
  totalMonthlyReserve,
} from '../src/utils/finance';

describe('finance utilities', () => {
  it('formats INR amounts with Indian grouping and signs', () => {
    assert.equal(formatCurrency(145000, '₹', 'INR'), '₹1,45,000');
    assert.equal(formatCurrency(-3200, '₹', 'INR'), '-₹3,200');
    assert.equal(formatCurrency(8500, '₹', 'INR', { signed: true }), '+₹8,500');
  });

  it('calculates sinking-fund monthly reserves across frequencies', () => {
    assert.equal(monthlyReserveForRenewal({ amount: 24000, frequency: 'annual' }), 2000);
    assert.equal(monthlyReserveForRenewal({ amount: 12000, frequency: 'half_yearly' }), 2000);
    assert.equal(monthlyReserveForRenewal({ amount: 4200, frequency: 'quarterly' }), 1400);
    assert.equal(monthlyReserveForRenewal({ amount: 1500, frequency: 'monthly' }), 1500);
    assert.equal(annualEquivalentForRenewal(4200, 'quarterly'), 16800);
  });

  it('ignores soft-deleted renewals in totalMonthlyReserve', () => {
    const sample = buildSampleData(new Date('2026-12-28T00:00:00'));
    const activeTotal = totalMonthlyReserve(sample.recurring_renewals);
    const withDeleted = sample.recurring_renewals.map((r, i) =>
      i === 0 ? { ...r, is_deleted: 1 as const } : r
    );
    assert.ok(totalMonthlyReserve(withDeleted) < activeTotal);
  });

  it('advances renewal due dates safely across month-ends and leap years', () => {
    assert.equal(advanceRenewalDueDate('2026-01-31', 'monthly'), '2026-02-28');
    assert.equal(advanceRenewalDueDate('2028-01-31', 'monthly'), '2028-02-29');
    assert.equal(advanceRenewalDueDate('2026-12-15', 'quarterly'), '2027-03-15');
    assert.equal(advanceRenewalDueDate('2026-08-10', 'half_yearly'), '2027-02-10');
    assert.equal(advanceRenewalDueDate('2026-02-28', 'annual'), '2027-02-28');
  });

  it('computes days until due date in local time', () => {
    const ref = new Date(2026, 11, 28); // 28 Dec 2026 local
    assert.equal(daysUntilDate('2026-12-28', ref), 0);
    assert.equal(daysUntilDate('2027-01-07', ref), 10);
    assert.equal(daysUntilDate('2026-12-25', ref), -3);
  });

  it('filters by household scope and excludes soft-deleted rows', () => {
    const ref = new Date(2026, 11, 28);
    const { transactions } = buildSampleData(ref);
    const modified = transactions.map((t, idx) =>
      idx === 0 ? { ...t, is_deleted: 1 as const } : t
    );

    // Combined hides soft-deleted AND both members' private entries (D2/UI-3).
    assert.equal(filterByScope(modified, 'combined').length, transactions.length - 2);
    assert.ok(filterByScope(modified, BASE_IDS.memberOwner).every((t) => t.created_by === BASE_IDS.memberOwner && t.is_deleted === 0));
    assert.ok(
      filterByScope(modified, BASE_IDS.memberSecond).every((t) => t.created_by === BASE_IDS.memberSecond && t.is_deleted === 0)
    );
  });

  it('computes dashboard metrics and rolls subcategories to parent categories', () => {
    const ref = new Date(2026, 11, 28);
    const base = buildBaseCatalog('2026-12-28T00:00:00.000Z');
    const sample = buildSampleData(ref);

    const metrics = computeDashboardMetrics(
      sample.transactions,
      sample.recurring_renewals,
      base.categories,
      'combined',
      ref
    );

    assert.equal(metrics.totalIncome, 233000);
    assert.ok(metrics.totalExpenses > 0);
    assert.equal(metrics.netCashFlow, metrics.totalIncome - metrics.totalExpenses);
    assert.ok(metrics.categoryBreakdown.some((c) => c.categoryId === BASE_IDS.catTravel));
    assert.ok(metrics.upcomingRenewals60d.length >= 3);
  });
});
