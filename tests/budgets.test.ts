import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { MIGRATIONS } from '../src/db/schema';
import { buildBaseCatalog, buildSampleData, BASE_IDS } from '../src/db/seedData';
import type {
  Category,
  CategoryBudget,
  HouseholdMember,
  RecurringRenewal,
  Transaction,
} from '../src/types/domain';
import {
  budgetProgress,
  budgetTotals,
  budgetWriteError,
  monthRange,
  monthlyReview,
  reviewShareText,
  rolloverCarry,
  spentForBudget,
} from '../src/utils/budgets';
import { buildBackupPayload, validateBackupPayload } from '../src/utils/sync';

const TS = '2026-12-01T00:00:00.000Z';
const OWNER = 'm-owner';
const OTHER = 'm-other';
const VIEWER = 'm-viewer';

function member(id: string, role: HouseholdMember['role']): HouseholdMember {
  return {
    id, household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0,
    visibility: 'shared', display_name: id, member_label: '', is_placeholder: role === 'owner' ? 0 : 1, role, status: 'active',
    color: '#000', joined_at: TS, auth_user_id: null,
  };
}
const members = [member(OWNER, 'owner'), member(OTHER, 'member'), member(VIEWER, 'viewer')];

function category(id: string, parent_id: string | null = null, kind: Category['kind'] = 'expense'): Category {
  return {
    id, household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0,
    visibility: 'shared', name: id, parent_id, kind, icon: 'i', color: '#123456', is_sample: 0,
  };
}
const categories = [
  category('food'),
  category('dining', 'food'),
  category('delivery', 'food'),
  category('home'),
  category('groceries', 'home'),
  category('income', null, 'income'),
];

function budget(partial: Partial<CategoryBudget>): CategoryBudget {
  return {
    id: 'b1', household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0,
    visibility: 'shared', category_id: 'food', member_id: null,
    monthly_amount: 10000, rollover: 0, is_sample: 0, ...partial,
  };
}

function tx(partial: Partial<Transaction>): Transaction {
  return {
    id: Math.random().toString(36).slice(2), household_id: 'h1', created_by: OWNER,
    updated_at: TS, is_deleted: 0, visibility: 'shared', account_id: 'a1',
    category_id: 'dining', type: 'expense', amount: 1000, occurred_at: '2026-12-10',
    title: 'Spend', notes: null, trip_tag: null, renewal_id: null, is_sample: 0,
    ...partial,
  };
}

const DEC = monthRange(2026, 11);

describe('#18 budget scope and privacy', () => {
  const txs = [
    tx({ amount: 3000, created_by: OWNER, visibility: 'shared' }),
    tx({ amount: 2000, created_by: OTHER, visibility: 'shared', category_id: 'delivery' }),
    tx({ amount: 5000, created_by: OTHER, visibility: 'private' }),
    tx({ amount: 700, created_by: OWNER, visibility: 'private' }),
    tx({ amount: 999, category_id: 'groceries' }),
    tx({ amount: 888, type: 'income', category_id: 'income' }),
  ];

  it('household budget counts shared spend incl. child categories only', () => {
    assert.equal(spentForBudget(budget({}), txs, categories, DEC), 5000);
  });

  it('personal budget counts only that member, incl. their private spend', () => {
    assert.equal(
      spentForBudget(budget({ member_id: OTHER, visibility: 'private' }), txs, categories, DEC),
      7000
    );
    assert.equal(
      spentForBudget(budget({ member_id: OWNER, visibility: 'private' }), txs, categories, DEC),
      3700
    );
  });

  it('progress lists only the scope budgets (no household+personal mixing)', () => {
    const budgets = [
      budget({ id: 'house' }),
      budget({ id: 'mine', member_id: OWNER, visibility: 'private' }),
      budget({ id: 'hers', member_id: OTHER, visibility: 'private' }),
    ];
    const combined = budgetProgress(budgets, txs, categories, 'combined', DEC, new Date(2026, 11, 15));
    assert.deepEqual(combined.map((p) => p.budget.id), ['house']);
    const hers = budgetProgress(budgets, txs, categories, OTHER, DEC, new Date(2026, 11, 15));
    assert.deepEqual(hers.map((p) => p.budget.id), ['hers']);
    assert.equal(hers[0].spent, 7000);
  });

  it('parent + child budgets: rows both shown, totals count parent only', () => {
    const budgets = [
      budget({ id: 'parent', category_id: 'food', monthly_amount: 10000 }),
      budget({ id: 'child', category_id: 'dining', monthly_amount: 4000 }),
    ];
    const progress = budgetProgress(budgets, txs, categories, 'combined', DEC, new Date(2026, 11, 15));
    assert.equal(progress.length, 2);
    assert.equal(progress.find((p) => p.budget.id === 'child')?.hasBudgetedAncestor, true);
    const totals = budgetTotals(progress);
    assert.equal(totals.budgeted, 10000);
    assert.equal(totals.spent, 5000);
  });
});

describe('#18 pace', () => {
  it('1st of month: small spend is comfortable, expected is 1/days', () => {
    const [p] = budgetProgress(
      [budget({})], [tx({ amount: 100, occurred_at: '2026-12-01' })],
      categories, 'combined', DEC, new Date(2026, 11, 1)
    );
    assert.equal(p.status, 'comfortable');
    assert.ok(Math.abs(p.expectedByToday - 10000 / 31) < 0.01);
  });

  it('mid-month overspend pace is fast with plain language', () => {
    const [p] = budgetProgress(
      [budget({})], [tx({ amount: 8000 })],
      categories, 'combined', DEC, new Date(2026, 11, 12)
    );
    assert.equal(p.status, 'fast');
    assert.match(p.paceLabel, /fast for the 12th/);
  });

  it('over budget and month-end states', () => {
    const [over] = budgetProgress(
      [budget({})], [tx({ amount: 12000 })],
      categories, 'combined', DEC, new Date(2026, 11, 20)
    );
    assert.equal(over.status, 'over');
    assert.equal(over.left, -2000);
    const [done] = budgetProgress(
      [budget({})], [tx({ amount: 5000 })],
      categories, 'combined', DEC, new Date(2027, 0, 5)
    );
    assert.equal(done.paceLabel, 'Month finished within budget');
  });

  it('leap February has 29 days', () => {
    assert.equal(monthRange(2028, 1).daysInMonth, 29);
    assert.equal(monthRange(2028, 1).end, '2028-02-29');
    assert.equal(monthRange(2026, 1).end, '2026-02-28');
  });
});

describe('#18 rollover', () => {
  it('carries last month unspent, capped at one month, never negative', () => {
    const b = budget({ rollover: 1, monthly_amount: 10000 });
    const txs = [tx({ amount: 4000, occurred_at: '2026-11-10' })];
    assert.equal(rolloverCarry(b, txs, categories, DEC), 6000);
    const [p] = budgetProgress([b], txs, categories, 'combined', DEC, new Date(2026, 11, 15));
    assert.equal(p.effectiveAmount, 16000);
    assert.equal(p.carry, 6000);
  });

  it('overspend last month carries nothing; rollover off carries nothing', () => {
    const txs = [tx({ amount: 15000, occurred_at: '2026-11-10' })];
    assert.equal(rolloverCarry(budget({ rollover: 1 }), txs, categories, DEC), 0);
    assert.equal(
      rolloverCarry(budget({ rollover: 0 }), [tx({ amount: 1, occurred_at: '2026-11-10' })], categories, DEC),
      0
    );
  });
});

describe('#18 write validation', () => {
  it('viewer cannot write; duplicate scope+category rejected; income category rejected', () => {
    const existing = [budget({ id: 'house' })];
    assert.match(
      budgetWriteError(members, existing, categories, {
        actorId: VIEWER, category_id: 'home', member_id: null, monthly_amount: 100,
      }) ?? '',
      /viewer/
    );
    assert.match(
      budgetWriteError(members, existing, categories, {
        actorId: OWNER, category_id: 'food', member_id: null, monthly_amount: 100,
      }) ?? '',
      /already exists/
    );
    // Same category as a personal budget is a different scope: allowed.
    assert.equal(
      budgetWriteError(members, existing, categories, {
        actorId: OWNER, category_id: 'food', member_id: OWNER, monthly_amount: 100,
      }),
      null
    );
    assert.match(
      budgetWriteError(members, [], categories, {
        actorId: OWNER, category_id: 'income', member_id: null, monthly_amount: 100,
      }) ?? '',
      /spending categories/
    );
    // Editing itself does not clash.
    assert.equal(
      budgetWriteError(members, existing, categories, {
        actorId: OWNER, category_id: 'food', member_id: null, monthly_amount: 100, editingId: 'house',
      }),
      null
    );
  });
});

describe('#18 monthly review', () => {
  const renewal = (partial: Partial<RecurringRenewal>): RecurringRenewal => ({
    id: 'r1', household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0,
    visibility: 'shared', title: 'Health insurance', category_id: 'home', account_id: null,
    amount: 32000, frequency: 'annual', next_due_date: '2027-01-20', auto_debit: 0,
    provider: null, policy_number: null, notes: null, last_paid_at: null,
    reminders_enabled: 1, is_sample: 0, ...partial,
  });
  const txs = [
    tx({ type: 'income', category_id: 'income', amount: 150000, occurred_at: '2026-12-01' }),
    tx({ type: 'income', category_id: 'income', amount: 140000, occurred_at: '2026-11-01' }),
    tx({ amount: 9000, occurred_at: '2026-12-05', trip_tag: 'Goa Trip' }),
    tx({ amount: 4000, occurred_at: '2026-11-05' }),
    tx({ amount: 6000, category_id: 'groceries', occurred_at: '2026-12-06' }),
    tx({ amount: 8000, category_id: 'groceries', occurred_at: '2026-11-06' }),
    tx({ amount: 50000, visibility: 'private', created_by: OTHER, occurred_at: '2026-12-07' }),
    tx({ amount: 32000, category_id: 'home', occurred_at: '2026-12-08', renewal_id: 'r-paid' }),
  ];
  const renewals = [
    renewal({ id: 'r-paid', title: 'Car service', amount: 32000, next_due_date: '2027-12-08', last_paid_at: '2026-12-08' }),
    renewal({ id: 'r-due', title: 'Health insurance', next_due_date: '2027-01-20' }),
    renewal({ id: 'r-private', title: 'Secret policy', visibility: 'private', created_by: OTHER, next_due_date: '2027-01-10' }),
  ];
  const budgets = [budget({ id: 'house', monthly_amount: 10000 })];

  it('combined review excludes private spend/renewals and compares last month', () => {
    const review = monthlyReview(txs, renewals, budgets, categories, 'combined', DEC, new Date(2026, 11, 31));
    assert.equal(review.income, 150000);
    assert.equal(review.spent, 9000 + 6000 + 32000);
    assert.equal(review.previousSpent, 12000);
    assert.equal(review.isEmpty, false);
    assert.equal(review.movers[0].categoryName, 'home');
    assert.equal(review.renewalsPaid.map((r) => r.title).join(), 'Car service');
    assert.deepEqual(review.renewalsUpcoming.map((r) => r.title), ['Health insurance']);
    assert.equal(review.topTrip?.tag, 'Goa Trip');
    // Food budget: 9000 of 10000 in December = hit, not miss.
    assert.equal(review.budgetHits.length, 1);
    assert.equal(review.budgetMisses.length, 0);
  });

  it('empty month is honest; share text can omit amounts', () => {
    const empty = monthlyReview([], [], [], categories, 'combined', DEC);
    assert.equal(empty.isEmpty, true);
    assert.match(
      reviewShareText(empty, { includeAmounts: true, scopeLabel: 'Combined household' }),
      /Nothing logged/
    );
    const review = monthlyReview(txs, renewals, budgets, categories, 'combined', DEC, new Date(2026, 11, 31));
    const noAmounts = reviewShareText(review, { includeAmounts: false, scopeLabel: 'Combined household' });
    assert.doesNotMatch(noAmounts, /₹/);
    assert.match(noAmounts, /Budgets: 1 of 1/);
    const withAmounts = reviewShareText(review, { includeAmounts: true, scopeLabel: 'Combined household' });
    assert.match(withAmounts, /₹/);
  });
});

describe('#18 backup + schema v4', () => {
  it('backup round-trips budgets; v3 backup without the table still imports', () => {
    const base = buildBaseCatalog(TS);
    const sample = buildSampleData(new Date(2026, 11, 30));
    assert.equal(sample.category_budgets.length, 2);
    assert.ok(sample.category_budgets.every((b) => b.is_sample === 1));
    const payload = buildBackupPayload({ ...base, ...sample });
    assert.equal(payload.schema_version, 10);
    const validated = validateBackupPayload(JSON.parse(JSON.stringify(payload)));
    assert.equal(validated.tables.category_budgets.length, 2);

    const v3 = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
    v3.schema_version = 3;
    delete (v3.tables as Record<string, unknown>).category_budgets;
    const imported = validateBackupPayload(v3);
    assert.deepEqual(imported.tables.category_budgets, []);
    assert.equal(imported.schema_version, 10);
    void BASE_IDS;
  });

  it('migration v4 creates category_budgets with sync metadata (node:sqlite)', (t) => {
    let DatabaseSync: new (path: string) => {
      exec: (sql: string) => void;
      prepare: (sql: string) => { all: () => Record<string, unknown>[]; run: (...p: unknown[]) => void };
      close: () => void;
    };
    try {
      DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync;
    } catch {
      t.skip('node:sqlite unavailable in this Node version');
      return;
    }
    const db = new DatabaseSync(':memory:');
    for (const migration of MIGRATIONS) db.exec(migration.sql);
    const cols = db.prepare("SELECT name FROM pragma_table_info('category_budgets')").all()
      .map((r) => r.name);
    for (const col of ['id', 'household_id', 'created_by', 'updated_at', 'is_deleted', 'visibility', 'category_id', 'member_id', 'monthly_amount', 'rollover']) {
      assert.ok(cols.includes(col), `missing ${col}`);
    }
    assert.equal(MIGRATIONS[MIGRATIONS.length - 1].version, 10);
    db.close();
  });
});
