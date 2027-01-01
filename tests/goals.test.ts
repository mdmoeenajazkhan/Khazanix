import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { MIGRATIONS } from '../src/db/schema';
import { buildBaseCatalog, buildSampleData } from '../src/db/seedData';
import type {
  Account, Category, GoalContribution, HouseholdMember, NetWorthSnapshot,
  SavingsGoal, Transaction, WealthItem,
} from '../src/types/domain';
import {
  computeNetWorth, fyStartYearOf, fySummaryCsv, fySummaryText, fyTaxSummary,
  goalProgress, goalProgressList, goalWriteError, goalsMonthlyNeeded,
  isStale, snapshotDelta, stalenessLabel,
} from '../src/utils/goals';
import { buildBackupPayload, validateBackupPayload } from '../src/utils/sync';

const TS = '2026-12-01T00:00:00.000Z';
const OWNER = 'm-owner'; const SPOUSE = 'm-spouse';
const REF = new Date(2026, 11, 30); // 30 Dec 2026

function goal(partial: Partial<SavingsGoal>): SavingsGoal {
  return { id: 'g1', household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0,
    visibility: 'shared', name: 'Emergency fund', icon: 'flag-outline', target_amount: 120000,
    target_date: '2027-06-30', member_id: null, status: 'active', started_at: '2026-12-01',
    completed_at: null, notes: null, is_sample: 0, ...partial };
}
function contribution(partial: Partial<GoalContribution>): GoalContribution {
  return { id: Math.random().toString(36).slice(2), household_id: 'h1', created_by: OWNER,
    updated_at: TS, is_deleted: 0, visibility: 'shared', goal_id: 'g1', amount: 10000,
    occurred_at: '2026-12-10', note: null, transaction_id: null, is_sample: 0, ...partial };
}
function wealth(partial: Partial<WealthItem>): WealthItem {
  return { id: Math.random().toString(36).slice(2), household_id: 'h1', created_by: OWNER,
    updated_at: TS, is_deleted: 0, visibility: 'shared', name: 'FD', kind: 'asset',
    category: 'fd', member_id: null, value: 100000, as_of_date: '2026-12-01',
    notes: null, is_sample: 0, ...partial };
}
function account(partial: Partial<Account>): Account {
  return { id: 'a1', household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0,
    visibility: 'shared', name: 'Bank', type: 'bank', institution: null,
    opening_balance: 50000, last4: null, is_sample: 0, ...partial };
}
function tx(partial: Partial<Transaction>): Transaction {
  return { id: Math.random().toString(36).slice(2), household_id: 'h1', created_by: OWNER,
    updated_at: TS, is_deleted: 0, visibility: 'shared', account_id: 'a1', category_id: 'ppf',
    type: 'expense', amount: 1000, occurred_at: '2026-06-10', title: 'Spend', notes: null,
    trip_tag: null, renewal_id: null, tags: [], split_lines: [], is_sample: 0, ...partial };
}
function category(id: string, name: string): Category {
  return { id, household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0,
    visibility: 'shared', name, parent_id: null, kind: 'expense', icon: 'i', color: '#123', is_sample: 0 };
}
const members: HouseholdMember[] = [
  { id: OWNER, household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0, visibility: 'shared',
    display_name: 'Owner', member_label: '', is_placeholder: 0, role: 'owner', status: 'active', color: '#111', joined_at: TS, auth_user_id: null },
  { id: 'm-viewer', household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0, visibility: 'shared',
    display_name: 'Viewer', member_label: '', is_placeholder: 1, role: 'viewer', status: 'active', color: '#222', joined_at: TS, auth_user_id: null },
];

describe('#22 goals monthly-needed boundaries', () => {
  it('counts calendar months inclusive to target month', () => {
    // 30 Dec -> 30 Jun: Dec,Jan,Feb,Mar,Apr,May,Jun = 7 months
    const p = goalProgress(goal({}), [], 'combined', REF);
    assert.equal(p.monthsLeft, 7);
    assert.equal(Math.round(p.monthlyNeeded!), Math.round(120000 / 7));
  });
  it('this month target needs the whole remainder this month', () => {
    const p = goalProgress(goal({ target_date: '2026-12-31' }),
      [contribution({ amount: 20000 })], 'combined', REF);
    assert.equal(p.monthsLeft, 1);
    assert.equal(p.monthlyNeeded, 100000);
  });
  it('past date: due now, plain language, no negative months', () => {
    const p = goalProgress(goal({ target_date: '2026-11-01' }), [], 'combined', REF);
    assert.equal(p.monthsLeft, 0);
    assert.equal(p.monthlyNeeded, 120000);
    assert.equal(p.status, 'past_date');
    assert.match(p.paceLabel, /passed/);
  });
  it('reached and no-date goals', () => {
    const reached = goalProgress(goal({}), [contribution({ amount: 130000 })], 'combined', REF);
    assert.equal(reached.remaining, 0);
    assert.equal(reached.monthlyNeeded, 0);
    assert.equal(reached.status, 'reached');
    const noDate = goalProgress(goal({ target_date: null }), [], 'combined', REF);
    assert.equal(noDate.monthlyNeeded, null);
    assert.equal(noDate.status, 'no_date');
  });
  it('pace ahead/behind from started_at', () => {
    const g = goal({ started_at: '2026-07-01', target_date: '2027-07-01' });
    assert.equal(goalProgress(g, [contribution({ amount: 110000 })], 'combined', REF).status, 'ahead');
    assert.equal(goalProgress(g, [contribution({ amount: 1000 })], 'combined', REF).status, 'behind');
  });
});

describe('#22 scope/private matrix', () => {
  const household = goal({});
  const personal = goal({ id: 'g2', member_id: SPOUSE, created_by: SPOUSE, visibility: 'private', name: 'Secret' });
  const contribs = [
    contribution({ amount: 10000 }),
    contribution({ amount: 5000, created_by: SPOUSE }), // spouse shared contribution counts household
    contribution({ goal_id: 'g2', amount: 7000, created_by: SPOUSE, visibility: 'private' }),
    contribution({ amount: 99999, created_by: SPOUSE, visibility: 'private' }), // private, wrong goal scope: never household
  ];
  it('household goal in Combined counts shared only; personal only in own scope', () => {
    const combined = goalProgressList([household, personal], contribs, 'combined', REF);
    assert.equal(combined.length, 1);
    assert.equal(combined[0].saved, 15000);
    const spouse = goalProgressList([household, personal], contribs, SPOUSE, REF);
    assert.equal(spouse.length, 1);
    assert.equal(spouse[0].goal.id, 'g2');
    assert.equal(spouse[0].saved, 7000);
    assert.equal(goalProgressList([household, personal], contribs, OWNER, REF).length, 0);
  });
  it('monthly-needed sums active dated goals in scope only', () => {
    const rows = goalProgressList([household, personal], contribs, 'combined', REF);
    assert.equal(Math.round(goalsMonthlyNeeded(rows)), Math.round((120000 - 15000) / 7));
  });
  it('viewer cannot write; personal goal only by that member', () => {
    assert.match(goalWriteError(members, 'm-viewer', { name: 'X', target_amount: 1, member_id: null })!, /viewer/);
    assert.match(goalWriteError(members, OWNER, { name: 'X', target_amount: 1, member_id: SPOUSE })!, /Only that member/);
    assert.equal(goalWriteError(members, OWNER, { name: 'X', target_amount: 1, member_id: null }), null);
  });
});

describe('#22 net worth', () => {
  const accounts = [
    account({}),
    account({ id: 'card', name: 'Card', type: 'credit_card', opening_balance: 0 }),
  ];
  const txs = [
    tx({ account_id: 'card', amount: 8000, occurred_at: '2026-12-05' }),
    tx({ account_id: 'a1', amount: 50000, type: 'income', occurred_at: '2026-12-01' }),
    tx({ account_id: 'a1', amount: 777777, created_by: SPOUSE, visibility: 'private', occurred_at: '2026-12-02' }),
  ];
  const items = [
    wealth({ value: 200000 }),
    wealth({ name: 'Home loan', kind: 'liability', category: 'home_loan', value: 900000, as_of_date: '2026-08-01' }),
    wealth({ name: 'Secret gold', category: 'gold', value: 50000, member_id: SPOUSE,
      created_by: SPOUSE, visibility: 'private' }),
  ];
  it('combined: balances shared only + household manual; private hidden', () => {
    const nw = computeNetWorth(accounts, txs, items, 'combined', REF);
    assert.equal(nw.breakdown.account_assets, 100000); // 50k opening + 50k income; private spend ignored
    assert.equal(nw.breakdown.card_liabilities, 8000);
    assert.equal(nw.breakdown.manual_assets, 200000);
    assert.equal(nw.breakdown.manual_liabilities, 900000);
    assert.equal(nw.netWorth, 100000 + 200000 - 8000 - 900000);
    assert.equal(nw.staleCount, 1); // home loan Aug -> stale
  });
  it('member scope: own manual item only, own entries move balances', () => {
    const nw = computeNetWorth(accounts, txs, items, SPOUSE, REF);
    assert.equal(nw.breakdown.manual_assets, 50000);
    assert.equal(nw.breakdown.manual_liabilities, 0);
    // opening balances are shared setup; spouse private spend overdraws the bank account
    assert.equal(nw.breakdown.account_assets, 0);
    assert.equal(nw.breakdown.card_liabilities, 777777 - 50000);
  });
  it('staleness labels', () => {
    assert.equal(stalenessLabel('2026-12-30', REF), 'updated today');
    assert.equal(stalenessLabel('2026-09-30', REF), 'updated 3 months ago');
    assert.equal(isStale('2026-09-30', REF), true); // 91 days
    assert.equal(isStale('2026-08-01', REF), true);
  });
  it('snapshot history delta is per scope', () => {
    const snap = (partial: Partial<NetWorthSnapshot>): NetWorthSnapshot => ({
      id: Math.random().toString(36).slice(2), household_id: 'h1', created_by: OWNER,
      updated_at: TS, is_deleted: 0, visibility: 'shared', member_id: null,
      snapshot_date: '2026-11-30', assets_total: 100, liabilities_total: 10, net_worth: 90,
      breakdown: { account_assets: 100, card_liabilities: 10, manual_assets: 0, manual_liabilities: 0 },
      is_sample: 0, ...partial });
    const rows = [
      snap({}),
      snap({ snapshot_date: '2026-12-30', net_worth: 140 }),
      snap({ snapshot_date: '2026-12-30', net_worth: 999, member_id: SPOUSE, created_by: SPOUSE, visibility: 'private' }),
    ];
    assert.equal(snapshotDelta(rows, 'combined').delta, 50);
    assert.equal(snapshotDelta(rows, SPOUSE).delta, null);
  });
});

describe('#22 FY tax summary', () => {
  const categories = [category('ppf', 'PPF / EPF'), category('term', 'Term Life'),
    category('med', 'Medical'), category('rent', 'Rent & Maintenance'), category('emi', 'EMI & Loans')];
  it('FY boundary 31 Mar / 1 Apr', () => {
    assert.equal(fyStartYearOf('2027-03-31'), 2026);
    assert.equal(fyStartYearOf('2027-04-01'), 2027);
    const rows = [
      tx({ occurred_at: '2027-03-31', amount: 1000 }),
      tx({ occurred_at: '2027-04-01', amount: 2000 }),
      tx({ occurred_at: '2026-03-31', amount: 4000 }),
    ];
    const s = fyTaxSummary(rows, categories, 'combined', 2026);
    assert.equal(s.sections.find((x) => x.key === '80c')!.total, 1000);
  });
  it('tag wins over category, counts once, rent/EMI never guessed, private hidden', () => {
    const rows = [
      tx({ category_id: 'ppf', amount: 50000 }), // category -> 80c
      tx({ category_id: 'med', amount: 30000 }), // category -> 80d
      tx({ category_id: 'rent', amount: 240000, tags: ['tax-hra'] }),
      tx({ category_id: 'rent', amount: 10000 }), // untagged rent: ignored
      tx({ category_id: 'emi', amount: 60000, tags: ['tax-home-loan-principal'] }),
      tx({ category_id: 'emi', amount: 90000, tags: ['tax-home-loan-interest'] }),
      tx({ category_id: 'ppf', amount: 5000, tags: ['tax-80d'] }), // tag wins, not 80c
      tx({ category_id: 'ppf', amount: 7777, created_by: SPOUSE, visibility: 'private' }),
      tx({ category_id: 'ppf', amount: 3333, type: 'income' }),
    ];
    const s = fyTaxSummary(rows, categories, 'combined', 2026);
    const total = (k: string) => s.sections.find((x) => x.key === k)!.total;
    assert.equal(total('80c'), 50000);
    assert.equal(total('80d'), 35000);
    assert.equal(total('hra'), 240000);
    assert.equal(total('home_loan_principal'), 60000);
    assert.equal(total('home_loan_interest'), 90000);
    assert.match(s.disclaimer, /not tax advice/);
    const text = fySummaryText(s, (n) => `Rs${n}`);
    assert.match(text, /not tax advice/);
    assert.match(text, /do not add the two caps/);
    assert.match(fySummaryCsv(s), /financial_year,section/);
  });
  it('split lines map by category', () => {
    const rows = [tx({ category_id: 'ppf', amount: 10000,
      split_lines: [{ category_id: 'ppf', amount: 6000 }, { category_id: 'med', amount: 4000 }] })];
    const s = fyTaxSummary(rows, categories, 'combined', 2026);
    assert.equal(s.sections.find((x) => x.key === '80c')!.total, 6000);
    assert.equal(s.sections.find((x) => x.key === '80d')!.total, 4000);
  });
});

describe('#22 backup + schema v6', () => {
  it('round-trips goals/wealth; v5 backup still imports with defaults', () => {
    const base = buildBaseCatalog(TS);
    const sample = buildSampleData(REF);
    assert.equal(sample.savings_goals.length, 1);
    assert.equal(sample.wealth_items.length, 2);
    const payload = buildBackupPayload({ ...base, ...sample });
    assert.equal(payload.schema_version, 10);
    const validated = validateBackupPayload(JSON.parse(JSON.stringify(payload)));
    assert.equal(validated.tables.savings_goals.length, 1);
    assert.equal(validated.tables.goal_contributions.length, 1);
    assert.equal(validated.tables.wealth_items.length, 2);
    const v5 = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
    v5.schema_version = 5;
    for (const k of ['savings_goals', 'goal_contributions', 'wealth_items', 'net_worth_snapshots']) {
      delete (v5.tables as Record<string, unknown>)[k];
    }
    const imported = validateBackupPayload(v5);
    assert.deepEqual(imported.tables.savings_goals, []);
    assert.equal(imported.schema_version, 10);
  });
  it('migration v6 creates goal/wealth tables with sync metadata (node:sqlite)', (t) => {
    let DatabaseSync: new (path: string) => {
      exec: (sql: string) => void;
      prepare: (sql: string) => { all: () => Record<string, unknown>[] };
      close: () => void;
    };
    try { DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync; }
    catch { t.skip('node:sqlite unavailable'); return; }
    const db = new DatabaseSync(':memory:');
    for (const m of MIGRATIONS) db.exec(m.sql);
    for (const table of ['savings_goals', 'goal_contributions', 'wealth_items', 'net_worth_snapshots']) {
      const cols = db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((r) => r.name);
      for (const col of ['id', 'household_id', 'created_by', 'updated_at', 'is_deleted', 'visibility']) {
        assert.ok(cols.includes(col), `${table}.${col}`);
      }
    }
    db.close();
  });
});
