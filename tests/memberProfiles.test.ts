import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { MIGRATIONS } from '../src/db/schema';
import { buildBaseCatalog, buildSampleSecondMember } from '../src/db/seedData';
import type {
  Category,
  CategoryBudget,
  DatabaseSnapshot,
  HouseholdMember,
  SavingsGoal,
  Transaction,
} from '../src/types/domain';
import { budgetWriteError, budgetsForScope, spentForBudget } from '../src/utils/budgets';
import { computeDashboardMetrics, filterByScope } from '../src/utils/finance';
import { goalWriteError, goalsForScope } from '../src/utils/goals';
import {
  addMemberError,
  authorWriteError,
  canManageMembers,
  canWrite,
  isPlaceholderMember,
  memberProfileSummary,
  memberStatusText,
  ownerInvariantError,
  removeMemberError,
  updateMemberError,
} from '../src/utils/members';
import { buildBackupPayload, validateBackupPayload } from '../src/utils/sync';

const TS = '2026-12-30T00:00:00.000Z';

function member(patch: Partial<HouseholdMember>): HouseholdMember {
  return {
    id: 'm-1',
    household_id: 'local-household',
    created_by: 'm-owner',
    updated_at: TS,
    is_deleted: 0,
    visibility: 'shared',
    display_name: 'Person',
    member_label: '',
    is_placeholder: 1,
    role: 'member',
    status: 'active',
    color: '#0F766E',
    joined_at: TS,
    auth_user_id: null,
    ...patch,
  };
}

const owner = member({
  id: 'm-owner', display_name: 'Md', role: 'owner', is_placeholder: 0,
});
const amma = member({
  id: 'm-amma', display_name: 'Fatima', member_label: 'Amma', role: 'viewer',
});
const flatmate = member({
  id: 'm-flat', display_name: 'Ravi', member_label: 'Flatmate', role: 'member',
});
const household = [owner, amma, flatmate];

function tx(patch: Partial<Transaction>): Transaction {
  return {
    id: 'tx-1', household_id: 'local-household', created_by: flatmate.id,
    updated_at: TS, is_deleted: 0, visibility: 'shared', account_id: 'acc-1',
    category_id: 'cat-food', type: 'expense', amount: 500,
    occurred_at: '2026-12-10', title: 'Groceries', notes: null,
    trip_tag: null, renewal_id: null, is_sample: 0, ...patch,
  };
}

const categories: Category[] = [{
  id: 'cat-food', household_id: 'local-household', created_by: owner.id,
  updated_at: TS, is_deleted: 0, visibility: 'shared', name: 'Food',
  parent_id: null, kind: 'expense', icon: 'i', color: '#123456', is_sample: 0,
}];

describe('#34 member label is display-only', () => {
  it('changing only the label changes no permission, scope or aggregate', () => {
    const relabelled = household.map((m) => ({ ...m, member_label: 'Accounts' }));
    for (const [a, b] of household.map((m, i) => [m, relabelled[i]] as const)) {
      assert.equal(canWrite(a.role), canWrite(b.role));
      assert.equal(canManageMembers(a.role), canManageMembers(b.role));
      assert.equal(authorWriteError(household, a.id), authorWriteError(relabelled, b.id));
    }
    assert.equal(ownerInvariantError(household), ownerInvariantError(relabelled));
    assert.equal(
      addMemberError(household, owner.id, 'New', 'member', 'Amma'),
      addMemberError(relabelled, owner.id, 'New', 'member', 'Accounts')
    );
    assert.equal(
      updateMemberError(household, owner.id, flatmate.id, { role: 'viewer' }),
      updateMemberError(relabelled, owner.id, flatmate.id, { role: 'viewer' })
    );
    assert.equal(
      removeMemberError(household, owner.id, flatmate.id),
      removeMemberError(relabelled, owner.id, flatmate.id)
    );

    const rows = [
      tx({ id: 'shared', visibility: 'shared' }),
      tx({ id: 'private', visibility: 'private', amount: 900 }),
      tx({ id: 'owner-private', created_by: owner.id, visibility: 'private', amount: 700 }),
    ];
    // Scope/private hiding depends on created_by + visibility only.
    assert.deepEqual(filterByScope(rows, 'combined').map((r) => r.id), ['shared']);
    assert.deepEqual(
      filterByScope(rows, flatmate.id).map((r) => r.id),
      ['shared', 'private']
    );
    const metrics = computeDashboardMetrics(rows, [], categories, 'combined');
    assert.equal(metrics.totalExpenses, 500);

    const budget: CategoryBudget = {
      id: 'b-1', household_id: 'local-household', created_by: owner.id,
      updated_at: TS, is_deleted: 0, visibility: 'private',
      category_id: 'cat-food', member_id: flatmate.id, monthly_amount: 5000,
      rollover: 0, is_sample: 0,
    };
    assert.equal(
      spentForBudget(budget, rows, categories, {
        key: '2026-12', start: '2026-12-01', end: '2026-12-31',
        label: 'December 2026', daysInMonth: 31,
      }),
      1400
    );
    assert.deepEqual(budgetsForScope([budget], flatmate.id), [budget]);
    assert.deepEqual(budgetsForScope([budget], 'combined'), []);
  });

  it('no scope/aggregate module reads member_label (grep proof)', () => {
    for (const file of [
      'src/utils/finance.ts',
      'src/utils/budgets.ts',
      'src/utils/goals.ts',
      'src/utils/ledger.ts',
      'src/utils/reminders.ts',
      'src/utils/capture.ts',
    ]) {
      assert.doesNotMatch(readFileSync(file, 'utf8'), /member_label/, file);
    }
  });

  it('label is optional, trimmed by repositories, length-capped, never required', () => {
    assert.equal(addMemberError(household, owner.id, 'New Person', 'member'), null);
    assert.equal(addMemberError(household, owner.id, 'New Person', 'member', ''), null);
    assert.match(
      addMemberError(household, owner.id, 'New Person', 'member', 'x'.repeat(61)) ?? '',
      /label/
    );
    assert.match(
      updateMemberError(household, owner.id, flatmate.id, { member_label: 'x'.repeat(61) }) ?? '',
      /label/
    );
    assert.equal(
      updateMemberError(household, owner.id, flatmate.id, { member_label: '' }),
      null
    );
  });

  it('profile summary shows role, label, status and joined date', () => {
    assert.equal(memberStatusText(amma), 'No login yet');
    assert.equal(memberStatusText(owner), 'Uses this device');
    assert.match(memberProfileSummary(amma), /Viewer · Amma · No login yet · Joined 2026-12-30/);
    assert.match(memberProfileSummary(owner), /Owner · Uses this device/);
  });
});

describe('#34 placeholder members are first-class', () => {
  it('entries can be attributed to a placeholder member; viewer guard unchanged', () => {
    assert.equal(isPlaceholderMember(flatmate), true);
    assert.equal(authorWriteError(household, flatmate.id), null);
    // A placeholder viewer still cannot author entries (viewer read-only).
    assert.match(authorWriteError(household, amma.id) ?? '', /viewer/);
    const rows = [tx({}), tx({ id: 'p', visibility: 'private' })];
    assert.deepEqual(filterByScope(rows, 'combined').map((r) => r.id), ['tx-1']);
    assert.equal(filterByScope(rows, flatmate.id).length, 2);
  });

  it('owner/admin can set up a budget and goal for a placeholder member', () => {
    assert.equal(
      budgetWriteError(household, [], categories, {
        actorId: owner.id, category_id: 'cat-food',
        member_id: amma.id, monthly_amount: 3000,
      }),
      null
    );
    assert.equal(
      goalWriteError(household, owner.id, {
        name: 'Amma medical fund', target_amount: 50000, member_id: amma.id,
      }),
      null
    );
    const goal: SavingsGoal = {
      id: 'g-1', household_id: 'local-household', created_by: owner.id,
      updated_at: TS, is_deleted: 0, visibility: 'private', name: 'Medical fund',
      icon: 'flag-outline', target_amount: 50000, target_date: null,
      member_id: amma.id, status: 'active', started_at: '2026-12-01',
      completed_at: null, notes: null, is_sample: 0,
    };
    assert.deepEqual(goalsForScope([goal], amma.id), [goal]);
    assert.deepEqual(goalsForScope([goal], 'combined'), []);
  });

  it('personal goals of a member who uses the app stay theirs; viewers cannot write', () => {
    const onDevice = { ...flatmate, is_placeholder: 0 as const };
    const members = [owner, amma, onDevice];
    assert.match(
      goalWriteError(members, owner.id, {
        name: 'Ravi goal', target_amount: 1000, member_id: onDevice.id,
      }) ?? '',
      /Only that member/
    );
    assert.match(
      goalWriteError(household, amma.id, {
        name: 'Nope', target_amount: 1000, member_id: amma.id,
      }) ?? '',
      /viewer/
    );
    assert.match(
      budgetWriteError(household, [], categories, {
        actorId: amma.id, category_id: 'cat-food',
        member_id: amma.id, monthly_amount: 100,
      }) ?? '',
      /viewer/
    );
    // A plain member cannot set up goals for someone else, placeholder or not.
    assert.match(
      goalWriteError(household, flatmate.id, {
        name: 'Nope', target_amount: 1000, member_id: amma.id,
      }) ?? '',
      /Only that member/
    );
  });

  it('owner cannot become a placeholder; edit stays owner/admin only', () => {
    assert.match(
      updateMemberError(household, owner.id, owner.id, { is_placeholder: 1 }) ?? '',
      /owner/
    );
    assert.match(
      updateMemberError(household, flatmate.id, flatmate.id, { member_label: 'Me' }) ?? '',
      /owner or an admin/
    );
    assert.equal(
      updateMemberError(household, owner.id, flatmate.id, { is_placeholder: 0 }),
      null
    );
  });
});

describe('#34 onboarding + seed names', () => {
  it('fresh install is a single owner, no assumed second member', () => {
    const base = buildBaseCatalog(TS);
    assert.equal(base.household_members.length, 1);
    assert.equal(base.household_members[0].role, 'owner');
    assert.equal(base.household_members[0].member_label, '');
    assert.equal(base.household_members[0].is_placeholder, 0);
  });

  it('sample member is clearly sample, not a spouse default', () => {
    const sample = buildSampleSecondMember(TS);
    assert.equal(sample.display_name, 'Sample member');
    assert.equal(sample.member_label, 'Sample');
    assert.equal(sample.is_placeholder, 1);
  });

  it('onboarding asks names only, with no spouse framing', () => {
    const src = readFileSync('src/screens/OnboardingScreen.tsx', 'utf8');
    assert.doesNotMatch(src, /spouse|wife|husband/i);
    assert.match(src, /Add another person \(optional\)/);
    assert.match(src, /One person is enough to start/);
  });
});

function snapshotWithMembers(): DatabaseSnapshot {
  const base = buildBaseCatalog(TS);
  return {
    ...base,
    household_members: [owner, amma, flatmate],
    transactions: [tx({})],
    recurring_renewals: [],
    attachments: [],
    category_budgets: [],
    recurring_templates: [],
    savings_goals: [],
    goal_contributions: [],
    wealth_items: [],
    net_worth_snapshots: [],
  };
}

describe('#34 backup v7 + older imports', () => {
  it('label, placeholder and status round-trip in a v7 backup', () => {
    const payload = buildBackupPayload(snapshotWithMembers());
    assert.equal(payload.schema_version, 10);
    const validated = validateBackupPayload(JSON.parse(JSON.stringify(payload)));
    const byId = new Map(validated.tables.household_members.map((m) => [m.id, m]));
    assert.equal(byId.get(amma.id)?.member_label, 'Amma');
    assert.equal(byId.get(amma.id)?.is_placeholder, 1);
    assert.equal(byId.get(amma.id)?.status, 'active');
    assert.equal(byId.get(owner.id)?.is_placeholder, 0);
    assert.equal(byId.get(flatmate.id)?.member_label, 'Flatmate');
  });

  it('v6 backup imports with empty label and placeholder defaults', () => {
    const payload = JSON.parse(JSON.stringify(buildBackupPayload(snapshotWithMembers())));
    payload.schema_version = 6;
    for (const m of payload.tables.household_members) {
      delete m.member_label;
      delete m.is_placeholder;
    }
    const validated = validateBackupPayload(payload);
    assert.equal(validated.schema_version, 10);
    const byId = new Map(validated.tables.household_members.map((m) => [m.id, m]));
    assert.equal(byId.get(amma.id)?.member_label, '');
    assert.equal(byId.get(amma.id)?.is_placeholder, 1);
    assert.equal(byId.get(owner.id)?.member_label, '');
    assert.equal(byId.get(owner.id)?.is_placeholder, 0);
  });
});

describe('#34 schema v7 migration (node:sqlite)', () => {
  it('adds member_label/is_placeholder, owner on-device, others placeholder', (t) => {
    let DatabaseSync: typeof import('node:sqlite').DatabaseSync;
    try {
      DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync;
    } catch {
      t.skip('node:sqlite unavailable in this Node version');
      return;
    }
    const db = new DatabaseSync(':memory:');
    for (const m of MIGRATIONS.filter((x) => x.version <= 6)) db.exec(m.sql);
    const ins = (sql: string, ...params: (string | number | null)[]) =>
      db.prepare(sql).run(...params);
    ins(
      `INSERT INTO households VALUES ('local-household','local-household','m-owner',?,0,'shared','Home','INR','₹')`,
      TS
    );
    ins(
      `INSERT INTO household_members (id, household_id, created_by, updated_at, is_deleted,
        visibility, display_name, role, status, color, joined_at, auth_user_id)
       VALUES ('m-owner','local-household','m-owner',?,0,'shared','Md','owner','active','#96600F',?,NULL)`,
      TS, TS
    );
    ins(
      `INSERT INTO household_members (id, household_id, created_by, updated_at, is_deleted,
        visibility, display_name, role, status, color, joined_at, auth_user_id)
       VALUES ('m-amma','local-household','m-owner',?,0,'shared','Fatima','viewer','active','#7C3AED',?,NULL)`,
      TS, TS
    );
    const v7 = MIGRATIONS.find((m) => m.version === 7);
    assert.ok(v7);
    db.exec(v7.sql);
    const rows = db
      .prepare('SELECT id, member_label, is_placeholder FROM household_members ORDER BY id')
      .all() as Record<string, unknown>[];
    assert.deepEqual(rows.map((r) => ({ ...r })), [
      { id: 'm-amma', member_label: '', is_placeholder: 1 },
      { id: 'm-owner', member_label: '', is_placeholder: 0 },
    ]);
    // Label stores free text; placeholder flag is constrained to 0/1.
    ins(`UPDATE household_members SET member_label = 'Amma' WHERE id = 'm-amma'`);
    assert.throws(() =>
      ins(`UPDATE household_members SET is_placeholder = 2 WHERE id = 'm-amma'`)
    );
    assert.equal(MIGRATIONS[MIGRATIONS.length - 1].version, 10);
    db.close();
  });
});
