import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { MIGRATIONS } from '../src/db/schema';
import { buildBaseCatalog, buildSampleData } from '../src/db/seedData';
import type { Category, RecurringTemplate, Transaction } from '../src/types/domain';
import { spentForBudget, monthRange } from '../src/utils/budgets';
import { parseImportCsv } from '../src/utils/capture';
import {
  computeAccountBalances, computeDashboardMetrics, filterByScope, filterLedgerTransactions,
} from '../src/utils/finance';
import {
  advanceTemplateDate, allTags, categoryAmounts, dueTemplates, nextTemplateDue,
  normalizeTags, splitError, tagTotals,
} from '../src/utils/ledger';
import { buildBackupPayload, serializeTransactionsToCsv, validateBackupPayload } from '../src/utils/sync';

const TS = '2026-12-01T00:00:00.000Z';
const OWNER = 'm-owner'; const SPOUSE = 'm-spouse';
function category(id: string, parent_id: string | null = null): Category {
  return { id, household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0,
    visibility: 'shared', name: id, parent_id, kind: 'expense', icon: 'i', color: '#123', is_sample: 0 };
}
const categories = [category('food'), category('dining', 'food'), category('home'), category('groceries', 'home')];
function tx(partial: Partial<Transaction>): Transaction {
  return { id: Math.random().toString(36).slice(2), household_id: 'h1', created_by: OWNER,
    updated_at: TS, is_deleted: 0, visibility: 'shared', account_id: 'a1', category_id: 'dining',
    type: 'expense', amount: 1000, occurred_at: '2026-12-10', title: 'Spend', notes: null,
    trip_tag: null, renewal_id: null, tags: [], split_lines: [], is_sample: 0, ...partial };
}
function template(partial: Partial<RecurringTemplate>): RecurringTemplate {
  return { id: 't1', household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0,
    visibility: 'shared', account_id: 'a1', category_id: 'home', type: 'expense', amount: 25000,
    title: 'SIP', notes: null, tags: [], frequency: 'monthly', next_due_date: '2026-12-05',
    last_confirmed_at: null, is_sample: 0, ...partial };
}

describe('#20 tags + search', () => {
  it('normalises tags and totals only scoped rows', () => {
    assert.deepEqual(normalizeTags('#Family  health,family #HEALTH'), ['family', 'health']);
    const rows = [
      tx({ amount: 500, tags: ['family'] }),
      tx({ amount: 300, tags: ['family', 'health'], created_by: SPOUSE }),
      tx({ amount: 900, tags: ['secret'], created_by: SPOUSE, visibility: 'private' }),
    ];
    assert.deepEqual(allTags(rows, 'combined'), ['family', 'health']); // shared only, private 'secret' hidden
    assert.deepEqual(allTags(rows, SPOUSE), ['family', 'health', 'secret']);
    const totals = tagTotals(filterByScope(rows, 'combined'));
    assert.deepEqual(totals, [{ tag: 'family', amount: 800, count: 2 }, { tag: 'health', amount: 300, count: 1 }]);
  });
  it('search matches tags/notes/category multi-token and tag filter, private hidden', () => {
    const rows = [
      tx({ title: 'Big Bazaar', tags: ['family'], notes: 'monthly stock' }),
      tx({ title: 'Gift', tags: ['secret'], created_by: SPOUSE, visibility: 'private' }),
    ];
    const scoped = filterByScope(rows, 'combined');
    assert.equal(filterLedgerTransactions(scoped, categories, [], { search: '#family stock' }).length, 1);
    assert.equal(filterLedgerTransactions(scoped, categories, [], { search: 'secret' }).length, 0);
    assert.equal(filterLedgerTransactions(scoped, categories, [], { tag: 'family' }).length, 1);
    assert.equal(filterLedgerTransactions(filterByScope(rows, SPOUSE), categories, [], { search: 'secret' }).length, 1);
  });
});

describe('#20 splits', () => {
  const split = tx({ amount: 1000, category_id: 'dining', tags: ['family'],
    split_lines: [{ category_id: 'dining', amount: 600 }, { category_id: 'groceries', amount: 400 }] });
  it('validates exact reconciliation in paise', () => {
    assert.equal(splitError(1000, split.split_lines!), null);
    assert.match(splitError(1000, [{ category_id: 'dining', amount: 600 }, { category_id: 'home', amount: 300 }])!, /add up/);
    assert.match(splitError(100, [{ category_id: 'dining', amount: 100 }])!, /at least two/);
    assert.deepEqual(categoryAmounts(split).map((l) => l.amount), [600, 400]);
  });
  it('balances/metrics count total once; breakdown and budgets use lines', () => {
    const accounts = [{ id: 'a1', household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0 as const,
      visibility: 'shared' as const, name: 'Bank', type: 'bank' as const, institution: null,
      opening_balance: 5000, last4: null, is_sample: 0 as const }];
    assert.equal(computeAccountBalances(accounts, [split], 'combined')[0].balance, 4000);
    const metrics = computeDashboardMetrics([split], [], categories, 'combined', new Date(2026, 11, 15));
    assert.equal(metrics.totalExpenses, 1000);
    assert.deepEqual(metrics.categoryBreakdown.map((b) => [b.categoryId, b.amount]).sort(),
      [['food', 600], ['home', 400]]);
    const budget = { id: 'b', household_id: 'h1', created_by: OWNER, updated_at: TS, is_deleted: 0 as const,
      visibility: 'shared' as const, category_id: 'food', member_id: null, monthly_amount: 5000,
      rollover: 0 as const, is_sample: 0 as const };
    assert.equal(spentForBudget(budget, [split], categories, monthRange(2026, 11)), 600);
  });
  it('CSV export one row per line, amount sums once, re-import regroups with tags', () => {
    const csv = serializeTransactionsToCsv([split], [], categories, []);
    const lines = csv.trim().split('\n');
    assert.equal(lines.length, 3); // header + 2 split lines
    const parsed = parseImportCsv(csv, categories, []);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].amount, 1000);
    assert.deepEqual(parsed.rows[0].tags, ['family']);
    assert.deepEqual(parsed.rows[0].split_lines.map((l) => l.amount), [600, 400]);
  });
});

describe('#20 recurring templates', () => {
  it('advances weekly/monthly with month-end clamp and skips backlog', () => {
    assert.equal(advanceTemplateDate('2026-01-31', 'monthly'), '2026-02-28');
    assert.equal(advanceTemplateDate('2026-12-28', 'weekly'), '2027-01-04');
    assert.equal(nextTemplateDue(template({ next_due_date: '2026-10-05' }), '2026-12-30'), '2027-01-05');
  });
  it('due list respects scope/private', () => {
    const rows = [template({}), template({ id: 't2', created_by: SPOUSE, visibility: 'private' }),
      template({ id: 't3', next_due_date: '2027-01-01' })];
    assert.deepEqual(dueTemplates(rows, 'combined', '2026-12-30').map((t) => t.id), ['t1']);
    assert.deepEqual(dueTemplates(rows, SPOUSE, '2026-12-30').map((t) => t.id), ['t2']);
  });
});

describe('#20 backup + schema v5', () => {
  it('round-trips templates/tags/splits; v4 backup still imports', () => {
    const base = buildBaseCatalog(TS);
    const sample = buildSampleData(new Date(2026, 11, 30));
    assert.equal(sample.recurring_templates.length, 1);
    const payload = buildBackupPayload({ ...base, ...sample });
    assert.equal(payload.schema_version, 10);
    const validated = validateBackupPayload(JSON.parse(JSON.stringify(payload)));
    assert.equal(validated.tables.recurring_templates.length, 1);
    const v4 = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
    v4.schema_version = 4;
    delete (v4.tables as Record<string, unknown>).recurring_templates;
    assert.deepEqual(validateBackupPayload(v4).tables.recurring_templates, []);
  });
  it('migration v5 adds columns + recurring_templates (node:sqlite)', (t) => {
    let DatabaseSync: new (path: string) => {
      exec: (sql: string) => void;
      prepare: (sql: string) => { all: () => Record<string, unknown>[] };
      close: () => void;
    };
    try { DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync; }
    catch { t.skip('node:sqlite unavailable'); return; }
    const db = new DatabaseSync(':memory:');
    for (const m of MIGRATIONS) db.exec(m.sql);
    const txCols = db.prepare("SELECT name FROM pragma_table_info('transactions')").all().map((r) => r.name);
    assert.ok(txCols.includes('tags') && txCols.includes('split_lines'));
    const tplCols = db.prepare("SELECT name FROM pragma_table_info('recurring_templates')").all().map((r) => r.name);
    for (const c of ['id', 'household_id', 'created_by', 'updated_at', 'is_deleted', 'visibility', 'next_due_date', 'frequency']) {
      assert.ok(tplCols.includes(c), `missing ${c}`);
    }
    assert.equal(MIGRATIONS[MIGRATIONS.length - 1].version, 10);
    db.close();
  });
});
