import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { MIGRATIONS } from '../src/db/schema';
import {
  buildBaseCatalog,
  buildSampleData,
  buildSampleSecondMember,
  buildWorkspaceCategories,
} from '../src/db/seedData';
import {
  DEFAULT_HOUSEHOLD_ID,
  DEFAULT_OWNER_MEMBER_ID,
  type DatabaseSnapshot,
  type DevicePreferences,
  type Household,
  type HouseholdMember,
  type Transaction,
} from '../src/types/domain';
import { budgetWriteError } from '../src/utils/budgets';
import {
  computeAccountBalances,
  computeDashboardMetrics,
  filterByScope,
  filterLedgerTransactions,
  searchVaultItems,
} from '../src/utils/finance';
import { scopedWriteError } from '../src/utils/goals';
import { allTags, dueTemplates } from '../src/utils/ledger';
import {
  addMemberError,
  authorWriteError,
  ownerInvariantError,
  removeMemberError,
} from '../src/utils/members';
import { planRenewalReminders } from '../src/utils/reminders';
import {
  buildBackupPayload,
  serializeTransactionsToCsv,
  validateBackupPayload,
} from '../src/utils/sync';
import {
  archiveWorkspaceError,
  archivedWorkspaceWriteError,
  createWorkspaceError,
  deriveWorkspaceScopedId,
  normalizeSnapshotWorkspaces,
  prefsAfterWorkspaceSwitch,
  prepareBackupImportTables,
  renameWorkspaceError,
  resolveActiveWorkspaceId,
  restoreWorkspaceError,
  scopeSnapshotToWorkspace,
  shouldShowWorkspaceSwitcher,
} from '../src/utils/workspaces';

const TS = '2026-12-30T00:00:00.000Z';
const HOME = DEFAULT_HOUSEHOLD_ID;
const PARENTS = 'ws-parents';
const COMPANY = 'ws-company';

function workspace(patch: Partial<Household>): Household {
  return {
    id: HOME,
    created_by: DEFAULT_OWNER_MEMBER_ID,
    updated_at: TS,
    is_deleted: 0,
    visibility: 'shared',
    name: 'Home',
    currency_code: 'INR',
    currency_symbol: '₹',
    workspace_type: 'household',
    icon: 'home-outline',
    status: 'active',
    archived_at: null,
    ...patch,
    household_id: patch.id ?? HOME,
  };
}

function member(patch: Partial<HouseholdMember>): HouseholdMember {
  return {
    id: 'm-1',
    household_id: HOME,
    created_by: DEFAULT_OWNER_MEMBER_ID,
    updated_at: TS,
    is_deleted: 0,
    visibility: 'shared',
    display_name: 'Person',
    member_label: '',
    person_id: patch.id ?? 'm-1',
    is_placeholder: 1,
    role: 'member',
    status: 'active',
    color: '#0F766E',
    joined_at: TS,
    auth_user_id: null,
    ...patch,
  };
}

const meta = (id: string, household_id: string, created_by: string) => ({
  id,
  household_id,
  created_by,
  updated_at: TS,
  is_deleted: 0 as const,
  visibility: 'shared' as const,
});

/** Two workspaces with a row in (almost) every table each. */
function twoWorkspaceSnapshot(): DatabaseSnapshot {
  const homeOwner = member({
    id: DEFAULT_OWNER_MEMBER_ID, display_name: 'Md', role: 'owner', is_placeholder: 0,
  });
  // Same person (person_id), viewer in Parents, owner at Home.
  const parentsViewer = member({
    id: 'm-md-parents', household_id: PARENTS, display_name: 'Md',
    person_id: DEFAULT_OWNER_MEMBER_ID, role: 'viewer', is_placeholder: 0,
  });
  const parentsOwner = member({
    id: 'm-amma', household_id: PARENTS, display_name: 'Fatima',
    member_label: 'Amma', role: 'owner', is_placeholder: 0,
  });
  const tx = (
    id: string, ws: string, by: string, amount: number, title: string,
    visibility: 'shared' | 'private' = 'shared'
  ): Transaction => ({
    ...meta(id, ws, by),
    visibility,
    account_id: `acc-${ws}`,
    category_id: `cat-${ws}`,
    type: 'expense',
    amount,
    occurred_at: '2026-12-10',
    title,
    notes: null,
    trip_tag: null,
    renewal_id: null,
    tags: [ws === HOME ? 'home-tag' : 'parents-tag'],
    split_lines: [],
    is_sample: 0,
  });
  const snap: DatabaseSnapshot = {
    households: [
      workspace({ id: HOME, name: 'Home' }),
      workspace({ id: PARENTS, name: 'Parents', updated_at: '2026-12-31T00:00:00.000Z' }),
    ],
    household_members: [homeOwner, parentsOwner, parentsViewer],
    accounts: [HOME, PARENTS].map((ws) => ({
      ...meta(`acc-${ws}`, ws, ws === HOME ? DEFAULT_OWNER_MEMBER_ID : 'm-amma'),
      name: `Bank ${ws}`, type: 'bank' as const, institution: null,
      opening_balance: ws === HOME ? 1000 : 5000, last4: null, is_sample: 0 as const,
    })),
    categories: [HOME, PARENTS].map((ws) => ({
      ...meta(`cat-${ws}`, ws, DEFAULT_OWNER_MEMBER_ID),
      name: 'Groceries', parent_id: null, kind: 'expense' as const,
      icon: 'cart-outline', color: '#C2432F', is_sample: 0 as const,
    })),
    transactions: [
      tx('tx-home', HOME, DEFAULT_OWNER_MEMBER_ID, 100, 'Home groceries'),
      tx('tx-home-private', HOME, DEFAULT_OWNER_MEMBER_ID, 50, 'Home private', 'private'),
      tx('tx-parents', PARENTS, 'm-amma', 900, 'Parents medicines'),
    ],
    recurring_renewals: [HOME, PARENTS].map((ws) => ({
      ...meta(`ren-${ws}`, ws, DEFAULT_OWNER_MEMBER_ID),
      title: `Insurance ${ws}`, category_id: `cat-${ws}`, account_id: `acc-${ws}`,
      amount: ws === HOME ? 1200 : 24000, frequency: 'annual' as const,
      next_due_date: '2027-01-05', auto_debit: 0 as const, provider: null,
      policy_number: null, notes: null, last_paid_at: null,
      reminders_enabled: 1 as const, is_sample: 0 as const,
    })),
    attachments: [HOME, PARENTS].map((ws) => ({
      ...meta(`att-${ws}`, ws, DEFAULT_OWNER_MEMBER_ID),
      title: `Policy ${ws}`, attachment_type: 'policy' as const,
      linked_entity_type: null, linked_entity_id: null, file_name: null,
      mime_type: null, local_file_uri: null, provider: null,
      policy_number: null, notes: null, expiry_date: null, is_sample: 0 as const,
    })),
    category_budgets: [HOME, PARENTS].map((ws) => ({
      ...meta(`bud-${ws}`, ws, DEFAULT_OWNER_MEMBER_ID),
      category_id: `cat-${ws}`, member_id: null, monthly_amount: 10000,
      rollover: 0 as const, is_sample: 0 as const,
    })),
    recurring_templates: [HOME, PARENTS].map((ws) => ({
      ...meta(`tpl-${ws}`, ws, DEFAULT_OWNER_MEMBER_ID),
      account_id: `acc-${ws}`, category_id: `cat-${ws}`, type: 'expense' as const,
      amount: 500, title: `SIP ${ws}`, notes: null, tags: [],
      frequency: 'monthly' as const, next_due_date: '2026-12-01',
      last_confirmed_at: null, is_sample: 0 as const,
    })),
    savings_goals: [HOME, PARENTS].map((ws) => ({
      ...meta(`goal-${ws}`, ws, DEFAULT_OWNER_MEMBER_ID),
      name: `Fund ${ws}`, icon: 'flag-outline', target_amount: 100000,
      target_date: null, member_id: null, status: 'active' as const,
      started_at: '2026-01-01', completed_at: null, notes: null, is_sample: 0 as const,
    })),
    goal_contributions: [HOME, PARENTS].map((ws) => ({
      ...meta(`con-${ws}`, ws, DEFAULT_OWNER_MEMBER_ID),
      goal_id: `goal-${ws}`, amount: 1000, occurred_at: '2026-12-01',
      note: null, transaction_id: null, is_sample: 0 as const,
    })),
    wealth_items: [HOME, PARENTS].map((ws) => ({
      ...meta(`wealth-${ws}`, ws, DEFAULT_OWNER_MEMBER_ID),
      name: `FD ${ws}`, kind: 'asset' as const, category: 'fd' as const,
      member_id: null, value: ws === HOME ? 2000 : 7000,
      as_of_date: '2026-12-01', notes: null, is_sample: 0 as const,
    })),
    net_worth_snapshots: [HOME, PARENTS].map((ws) => ({
      ...meta(`snap-${ws}`, ws, DEFAULT_OWNER_MEMBER_ID),
      member_id: null, snapshot_date: '2026-12-01', assets_total: 3000,
      liabilities_total: 0, net_worth: 3000,
      breakdown: {
        account_assets: 1000, card_liabilities: 0,
        manual_assets: 2000, manual_liabilities: 0,
      },
      is_sample: 0 as const,
    })),
  };
  return snap;
}

describe('#35 migration: single household -> first workspace (lossless)', () => {
  it('v7 snapshot normalises with every row kept and defaults filled', () => {
    const base = buildBaseCatalog(TS);
    const sample = buildSampleData(new Date('2026-12-30T00:00:00Z'));
    const v7 = {
      ...base,
      household_members: [...base.household_members, buildSampleSecondMember(TS)],
      accounts: sample.accounts,
      transactions: sample.transactions,
      recurring_renewals: sample.recurring_renewals,
      attachments: sample.attachments,
      category_budgets: sample.category_budgets,
      recurring_templates: sample.recurring_templates,
      savings_goals: sample.savings_goals,
      goal_contributions: sample.goal_contributions,
      wealth_items: sample.wealth_items,
      net_worth_snapshots: [],
    } as unknown as DatabaseSnapshot;
    // Strip #35 fields to simulate a real v7 fixture.
    for (const h of v7.households as unknown as Record<string, unknown>[]) {
      delete h.workspace_type; delete h.icon; delete h.status; delete h.archived_at;
    }
    for (const m of v7.household_members as unknown as Record<string, unknown>[]) {
      delete m.person_id;
    }
    const countsBefore = Object.fromEntries(
      Object.entries(v7).map(([k, rows]) => [k, (rows as unknown[]).length])
    );
    const idsBefore = Object.fromEntries(
      Object.entries(v7).map(([k, rows]) => [
        k, (rows as { id: string }[]).map((r) => r.id).sort(),
      ])
    );
    const { snapshot, changed } = normalizeSnapshotWorkspaces(v7);
    assert.equal(changed, true);
    for (const [table, rows] of Object.entries(snapshot)) {
      // #36: a pre-v9 snapshot gains an empty audit_log, nothing else.
      if (table === 'audit_log') {
        assert.deepEqual(rows, []);
        continue;
      }
      assert.equal((rows as unknown[]).length, countsBefore[table], table);
      assert.deepEqual(
        (rows as { id: string }[]).map((r) => r.id).sort(),
        idsBefore[table],
        table
      );
    }
    assert.equal(snapshot.households[0].workspace_type, 'household');
    assert.equal(snapshot.households[0].status, 'active');
    assert.equal(snapshot.households[0].name, 'Our Family Finance');
    for (const m of snapshot.household_members) assert.equal(m.person_id, m.id);
    // Idempotent.
    assert.equal(normalizeSnapshotWorkspaces(snapshot).changed, false);
  });

  it('orphan household_id synthesises a workspace instead of hiding data', () => {
    const snap = twoWorkspaceSnapshot();
    snap.households = snap.households.filter((h) => h.id === HOME);
    const { snapshot } = normalizeSnapshotWorkspaces(snap);
    assert.ok(snapshot.households.some((h) => h.id === PARENTS));
    assert.equal(snapshot.transactions.length, 3);
  });

  it('schema v8 migration (node:sqlite) preserves v7 rows', (t) => {
    let DatabaseSync: typeof import('node:sqlite').DatabaseSync;
    try {
      DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync;
    } catch {
      t.skip('node:sqlite unavailable in this Node version');
      return;
    }
    const db = new DatabaseSync(':memory:');
    for (const m of MIGRATIONS.filter((x) => x.version <= 7)) db.exec(m.sql);
    const ins = (sql: string, ...params: (string | number | null)[]) =>
      db.prepare(sql).run(...params);
    ins(
      `INSERT INTO households VALUES ('local-household','local-household','m-owner',?,0,'shared','Home','INR','₹')`,
      TS
    );
    ins(
      `INSERT INTO household_members (id, household_id, created_by, updated_at, is_deleted,
        visibility, display_name, member_label, is_placeholder, role, status, color, joined_at, auth_user_id)
       VALUES ('m-owner','local-household','m-owner',?,0,'shared','Md','',0,'owner','active','#96600F',?,NULL)`,
      TS, TS
    );
    ins(
      `INSERT INTO accounts (id, household_id, created_by, updated_at, is_deleted, visibility,
        name, type, institution, opening_balance, last4, is_sample)
       VALUES ('a1','local-household','m-owner',?,0,'shared','Bank','bank',NULL,1000,NULL,0)`,
      TS
    );
    ins(
      `INSERT INTO categories (id, household_id, created_by, updated_at, is_deleted, visibility,
        name, parent_id, kind, icon, color, is_sample)
       VALUES ('c1','local-household','m-owner',?,0,'shared','Groceries',NULL,'expense','cart','#000',0)`,
      TS
    );
    ins(
      `INSERT INTO transactions (id, household_id, created_by, updated_at, is_deleted, visibility,
        account_id, category_id, type, amount, occurred_at, title, notes, trip_tag, renewal_id, is_sample)
       VALUES ('t1','local-household','m-owner',?,0,'private','a1','c1','expense',42,'2026-12-01','Keep me',NULL,NULL,NULL,0)`,
      TS
    );
    const v8 = MIGRATIONS.find((m) => m.version === 8);
    assert.ok(v8);
    db.exec(v8.sql);
    const household = db.prepare('SELECT * FROM households').get() as Record<string, unknown>;
    assert.equal(household.name, 'Home');
    assert.equal(household.workspace_type, 'household');
    assert.equal(household.status, 'active');
    assert.equal(household.archived_at, null);
    const memberRow = db
      .prepare('SELECT person_id FROM household_members WHERE id = ?')
      .get('m-owner') as Record<string, unknown>;
    assert.equal(memberRow.person_id, 'm-owner');
    const txRow = db.prepare('SELECT title, amount, visibility FROM transactions').get() as Record<string, unknown>;
    assert.deepEqual({ ...txRow }, { title: 'Keep me', amount: 42, visibility: 'private' });
    assert.throws(() =>
      ins(`UPDATE households SET workspace_type = 'spaceship' WHERE id = 'local-household'`)
    );
    assert.throws(() =>
      ins(`UPDATE households SET status = 'deleted' WHERE id = 'local-household'`)
    );
    assert.equal(MIGRATIONS[MIGRATIONS.length - 1].version, 10);
    db.close();
  });
});

describe('#35 isolation matrix', () => {
  const snap = twoWorkspaceSnapshot();
  const home = scopeSnapshotToWorkspace(snap, HOME);
  const parents = scopeSnapshotToWorkspace(snap, PARENTS);

  it('every table scopes to exactly one workspace', () => {
    for (const [table, rows] of Object.entries(home)) {
      for (const row of rows as { household_id: string }[]) {
        assert.equal(row.household_id, HOME, table);
      }
    }
    assert.equal(home.households.length, 1);
    assert.equal(parents.households[0].name, 'Parents');
    assert.equal(home.transactions.length, 2);
    assert.equal(parents.transactions.length, 1);
  });

  it('dashboard, balances and reserve never mix workspaces', () => {
    const now = new Date('2026-12-15T00:00:00Z');
    const homeMetrics = computeDashboardMetrics(
      home.transactions, home.recurring_renewals, home.categories, 'combined', now
    );
    assert.equal(homeMetrics.totalExpenses, 100); // private 50 hidden in Combined
    const parentsMetrics = computeDashboardMetrics(
      parents.transactions, parents.recurring_renewals, parents.categories, 'combined', now
    );
    assert.equal(parentsMetrics.totalExpenses, 900);
    assert.equal(homeMetrics.monthlyReserveNeeded, 100);
    assert.equal(parentsMetrics.monthlyReserveNeeded, 2000);
    const balances = computeAccountBalances(home.accounts, home.transactions, 'combined');
    assert.equal(balances.length, 1);
    assert.equal(balances[0].account.id, `acc-${HOME}`);
  });

  it('search, tags, vault, templates and reminders stay in-workspace', () => {
    const found = filterLedgerTransactions(
      filterByScope(home.transactions, 'combined'),
      home.categories,
      home.accounts,
      { search: 'Parents' }
    );
    assert.equal(found.length, 0);
    assert.deepEqual(allTags(home.transactions, 'combined'), ['home-tag']);
    assert.equal(searchVaultItems(home.attachments, 'Parents').length, 0);
    assert.equal(searchVaultItems(parents.attachments, 'Policy').length, 1);
    assert.equal(dueTemplates(home.recurring_templates, 'combined', '2026-12-30').length, 1);
    const plan = planRenewalReminders(
      home.recurring_renewals, new Date('2026-12-30T00:00:00Z'), '₹', 'INR'
    );
    assert.ok(plan.every((r) => !r.body.includes('24000') && !r.title.includes(PARENTS)));
    assert.ok(plan.length > 0);
  });

  it('private entries stay hidden in Combined inside each workspace', () => {
    assert.equal(filterByScope(home.transactions, 'combined').length, 1);
    assert.equal(filterByScope(home.transactions, DEFAULT_OWNER_MEMBER_ID).length, 2);
    // Parents viewer (same person) sees no Home private entry: not in scope at all.
    assert.equal(
      filterByScope(parents.transactions, 'm-md-parents').some((t) => t.id === 'tx-home-private'),
      false
    );
  });

  it('CSV export of a scoped snapshot contains one workspace only', () => {
    const csv = serializeTransactionsToCsv(
      home.transactions, home.accounts, home.categories, home.household_members
    );
    assert.ok(csv.includes('Home groceries'));
    assert.ok(!csv.includes('Parents medicines'));
  });

  it('cross-workspace references are rejected by write validation', () => {
    const members = snap.household_members;
    assert.match(
      budgetWriteError(members, snap.category_budgets, snap.categories, {
        actorId: DEFAULT_OWNER_MEMBER_ID,
        category_id: `cat-${PARENTS}`,
        member_id: null,
        monthly_amount: 100,
      }) ?? '',
      /not in this workspace/
    );
    assert.match(
      scopedWriteError(members, DEFAULT_OWNER_MEMBER_ID, 'm-amma', 'goals') ?? '',
      /not in this workspace/
    );
  });
});

describe('#35 roles per workspace + membership identity', () => {
  const snap = twoWorkspaceSnapshot();
  const members = snap.household_members;

  it('same person, different role per workspace; viewer read-only there', () => {
    const home = members.find((m) => m.id === DEFAULT_OWNER_MEMBER_ID)!;
    const parents = members.find((m) => m.id === 'm-md-parents')!;
    assert.equal(home.person_id, parents.person_id);
    assert.equal(home.role, 'owner');
    assert.equal(parents.role, 'viewer');
    assert.equal(authorWriteError(members, home.id), null);
    assert.match(authorWriteError(members, parents.id) ?? '', /viewer/);
  });

  it('exactly one owner per workspace, not per device', () => {
    assert.equal(ownerInvariantError(members), null);
    assert.equal(ownerInvariantError(members, HOME), null);
    assert.equal(ownerInvariantError(members, PARENTS), null);
    const broken = members.map((m) =>
      m.id === 'm-md-parents' ? { ...m, role: 'owner' as const } : m
    );
    assert.match(ownerInvariantError(broken, PARENTS) ?? '', /only one owner/);
    assert.equal(ownerInvariantError(broken, HOME), null);
  });

  it('member management cannot cross workspaces', () => {
    // Home owner cannot remove a Parents member; Parents owner can add there.
    assert.match(
      removeMemberError(members, DEFAULT_OWNER_MEMBER_ID, 'm-amma') ?? '',
      /not found/i
    );
    assert.equal(addMemberError(members, 'm-amma', 'New Person', 'member'), null);
    assert.match(
      addMemberError(members, 'm-md-parents', 'New Person', 'member') ?? '',
      /owner or an admin/
    );
  });

  it('create/rename/archive are owner/admin gated', () => {
    assert.match(
      createWorkspaceError({
        name: 'Flat', type: 'group', actorRole: 'viewer', actorWorkspaceArchived: false,
      }) ?? '',
      /owner or an admin/
    );
    assert.equal(
      createWorkspaceError({
        name: 'Flat', type: 'group', actorRole: 'admin', actorWorkspaceArchived: false,
      }),
      null
    );
    assert.match(
      renameWorkspaceError({ name: 'X', actorRole: 'member', archived: false }) ?? '',
      /owner or an admin/
    );
    assert.match(
      renameWorkspaceError({ name: 'X', actorRole: 'owner', archived: true }) ?? '',
      /archived/
    );
  });
});

describe('#35 switching, switcher visibility, archive', () => {
  const snap = twoWorkspaceSnapshot();

  it('switcher hidden with one workspace, shown with two', () => {
    assert.equal(shouldShowWorkspaceSwitcher([workspace({ id: HOME })]), false);
    assert.equal(shouldShowWorkspaceSwitcher(snap.households), true);
    assert.equal(
      shouldShowWorkspaceSwitcher([
        workspace({ id: HOME }),
        workspace({ id: PARENTS, status: 'archived', is_deleted: 1 }),
      ]),
      false
    );
  });

  it('active workspace resolution falls back safely', () => {
    assert.equal(resolveActiveWorkspaceId(snap.households, PARENTS), PARENTS);
    assert.equal(resolveActiveWorkspaceId(snap.households, 'gone'), HOME);
    assert.equal(resolveActiveWorkspaceId([], null), HOME);
    const archivedOnly = [
      workspace({ id: HOME, status: 'archived' }),
      workspace({ id: PARENTS }),
    ];
    assert.equal(resolveActiveWorkspaceId(archivedOnly, 'gone'), PARENTS);
    // Archived may still be opened read-only when explicitly chosen.
    assert.equal(resolveActiveWorkspaceId(archivedOnly, HOME), HOME);
  });

  it('switching persists workspace + remembered member, clears last account', () => {
    const prefs: DevicePreferences = {
      last_used_account_id: `acc-${HOME}`,
      active_member_id: DEFAULT_OWNER_MEMBER_ID,
      active_workspace_id: HOME,
      active_member_by_workspace: { [PARENTS]: 'm-amma' },
      biometric_lock_enabled: false,
      has_initialized_seed: true,
      has_completed_onboarding: true,
      theme_preference: 'system',
      category_rules: [],
      reminders_enabled: false,
      last_backup_at: null,
    };
    const next = prefsAfterWorkspaceSwitch(prefs, PARENTS, snap.household_members);
    assert.equal(next.active_workspace_id, PARENTS);
    assert.equal(next.active_member_id, 'm-amma');
    assert.equal(next.active_member_by_workspace[HOME], DEFAULT_OWNER_MEMBER_ID);
    assert.equal(next.last_used_account_id, null);
    const back = prefsAfterWorkspaceSwitch(next, HOME, snap.household_members);
    assert.equal(back.active_member_id, DEFAULT_OWNER_MEMBER_ID);
    // Remembered member removed meanwhile -> owner fallback.
    const stale = prefsAfterWorkspaceSwitch(
      { ...prefs, active_member_by_workspace: { [PARENTS]: 'm-gone' } },
      PARENTS,
      snap.household_members
    );
    assert.equal(stale.active_member_id, 'm-amma');
  });

  it('archive: last active cannot archive; archived is read-only; restore gated', () => {
    assert.match(
      archiveWorkspaceError({
        households: [workspace({ id: HOME })], workspaceId: HOME, actorRole: 'owner',
      }) ?? '',
      /only active workspace/
    );
    assert.equal(
      archiveWorkspaceError({
        households: snap.households, workspaceId: PARENTS, actorRole: 'owner',
      }),
      null
    );
    assert.match(
      archiveWorkspaceError({
        households: snap.households, workspaceId: PARENTS, actorRole: 'viewer',
      }) ?? '',
      /owner or an admin/
    );
    const archived = workspace({ id: PARENTS, name: 'Parents', status: 'archived' });
    assert.match(archivedWorkspaceWriteError(archived) ?? '', /read-only/);
    assert.equal(archivedWorkspaceWriteError(workspace({ id: HOME })), null);
    assert.equal(
      restoreWorkspaceError({
        households: [workspace({ id: HOME }), archived],
        workspaceId: PARENTS,
        actorRole: 'admin',
      }),
      null
    );
    assert.match(
      restoreWorkspaceError({
        households: snap.households, workspaceId: PARENTS, actorRole: 'owner',
      }) ?? '',
      /not archived/
    );
  });
});

describe('#35 templates + sample data per workspace', () => {
  it('group/company templates are distinct, scoped, parent-linked', () => {
    const group = buildWorkspaceCategories('group', 'ws-flat', 'm-flat-owner', TS);
    const company = buildWorkspaceCategories('company', COMPANY, 'm-co-owner', TS);
    assert.ok(group.some((c) => c.name === 'Contributions'));
    assert.ok(company.some((c) => c.name === 'Client Payments'));
    assert.ok(company.some((c) => c.name === 'Salaries & Contractors'));
    for (const c of [...group, ...company]) {
      assert.equal(c.household_id, group.includes(c) ? 'ws-flat' : COMPANY);
    }
    const ids = new Set([...group, ...company].map((c) => c.id));
    assert.equal(ids.size, group.length + company.length);
    for (const c of company) {
      if (c.parent_id) assert.ok(company.some((p) => p.id === c.parent_id));
    }
    // Household template for a new workspace mirrors base names, new ids.
    const household = buildWorkspaceCategories('household', PARENTS, 'm-amma', TS);
    const base = buildBaseCatalog(TS).categories;
    assert.deepEqual(
      household.map((c) => c.name).sort(),
      base.map((c) => c.name).sort()
    );
    assert.ok(household.every((c) => !base.some((b) => b.id === c.id)));
  });

  it('sample data is workspace-scoped with derived ids, purgeable per workspace', () => {
    const second = buildSampleSecondMember(TS, PARENTS, 'm-amma');
    assert.equal(second.household_id, PARENTS);
    assert.notEqual(second.id, buildSampleSecondMember(TS).id);
    const sample = buildSampleData(
      new Date('2026-12-30T00:00:00Z'), second.id, PARENTS, 'm-amma'
    );
    const homeSample = buildSampleData(new Date('2026-12-30T00:00:00Z'));
    for (const rows of Object.values(sample)) {
      for (const row of rows as { household_id: string; is_sample: number }[]) {
        assert.equal(row.household_id, PARENTS);
        assert.equal(row.is_sample, 1);
      }
    }
    const sampleIds = new Set(
      Object.values(sample).flatMap((rows) => (rows as { id: string }[]).map((r) => r.id))
    );
    for (const rows of Object.values(homeSample)) {
      for (const row of rows as { id: string }[]) assert.ok(!sampleIds.has(row.id));
    }
    // References follow derived ids (account/category of a sample entry).
    const tx = sample.transactions[0];
    assert.ok(sample.accounts.some((a) => a.id === tx.account_id));
    const cats = buildWorkspaceCategories('household', PARENTS, 'm-amma', TS);
    assert.ok(cats.some((c) => c.id === tx.category_id));
    assert.equal(
      deriveWorkspaceScopedId(HOME, 'anything'),
      'anything',
      'default workspace keeps legacy ids'
    );
  });
});

describe('#35 backup scope + import targeting', () => {
  const snap = twoWorkspaceSnapshot();

  it('export all vs one workspace; v8 round-trip validates', () => {
    const all = buildBackupPayload(snap, '0.2.0', HOME, 'all');
    assert.equal(all.schema_version, 10);
    assert.equal(all.scope, 'all');
    assert.equal(all.tables.households.length, 2);
    const one = buildBackupPayload(snap, '0.2.0', PARENTS, 'workspace');
    assert.equal(one.scope, 'workspace');
    assert.equal(one.tables.households.length, 1);
    assert.ok(
      Object.values(one.tables).every((rows) =>
        (rows as { household_id: string }[]).every((r) => r.household_id === PARENTS)
      )
    );
    const validated = validateBackupPayload(JSON.parse(JSON.stringify(all)));
    assert.equal(validated.schema_version, 10);
    assert.equal(validated.tables.transactions.length, 3);
  });

  it('v1-v7 backup imports into the chosen workspace, remapped safely', () => {
    // A v7 single-household backup from another device (stable seed ids).
    const base = buildBaseCatalog(TS);
    const legacy = {
      schema_version: 7,
      app_version: '0.2.0',
      exported_at: TS,
      household_id: HOME,
      tables: {
        ...base,
        transactions: [{
          ...meta('tx-legacy', HOME, DEFAULT_OWNER_MEMBER_ID),
          account_id: 'acc-legacy', category_id: base.categories[0].id,
          type: 'expense', amount: 10, occurred_at: '2026-12-01',
          title: 'Legacy entry', notes: null, trip_tag: null, renewal_id: null,
          tags: [], split_lines: [], is_sample: 0,
        }],
        recurring_renewals: [],
        attachments: [],
        category_budgets: [],
        recurring_templates: [],
        savings_goals: [],
        goal_contributions: [],
        wealth_items: [],
        net_worth_snapshots: [],
      },
    };
    const validated = validateBackupPayload(JSON.parse(JSON.stringify(legacy)));
    assert.equal(validated.schema_version, 10);
    assert.equal(validated.tables.households[0].workspace_type, 'household');

    const prepared = prepareBackupImportTables({
      payload: validated,
      local: snap,
      targetWorkspaceId: PARENTS,
    });
    assert.equal(prepared.remapped, true);
    // Chosen workspace keeps its identity; no household row overwrites it.
    assert.equal(prepared.tables.households.length, 0);
    for (const rows of Object.values(prepared.tables)) {
      for (const row of rows as { household_id: string }[]) {
        assert.equal(row.household_id, PARENTS);
      }
    }
    // Stable owner id from the backup cannot collide with Home's owner.
    const importedOwner = prepared.tables.household_members[0];
    assert.notEqual(importedOwner.id, DEFAULT_OWNER_MEMBER_ID);
    // Parents already has an owner -> imported owner demoted, data kept.
    assert.equal(importedOwner.role, 'admin');
    assert.equal(prepared.tables.transactions[0].title, 'Legacy entry');
    assert.equal(prepared.tables.transactions[0].created_by, importedOwner.id);
    // Re-import is deterministic (same derived ids -> LWW, no duplicates).
    const again = prepareBackupImportTables({
      payload: validated, local: snap, targetWorkspaceId: PARENTS,
    });
    assert.deepEqual(
      again.tables.transactions.map((t) => t.id),
      prepared.tables.transactions.map((t) => t.id)
    );
  });

  it('same-workspace and all-workspaces backups merge as-is', () => {
    const one = buildBackupPayload(snap, '0.2.0', PARENTS, 'workspace');
    const same = prepareBackupImportTables({
      payload: one, local: snap, targetWorkspaceId: PARENTS,
    });
    assert.equal(same.remapped, false);
    assert.equal(same.tables.households[0].id, PARENTS);

    const all = buildBackupPayload(snap, '0.2.0', HOME, 'all');
    const restored = prepareBackupImportTables({
      payload: all, local: snap, targetWorkspaceId: COMPANY,
    });
    assert.equal(restored.remapped, false);
    assert.equal(restored.tables.households.length, 2);
  });
});

describe('#35 repository parity (source proof)', () => {
  const web = readFileSync(new URL('../src/db/webRepository.ts', import.meta.url), 'utf8');
  const sqlite = readFileSync(
    new URL('../src/db/sqliteRepository.ts', import.meta.url),
    'utf8'
  );
  const context = readFileSync(
    new URL('../src/context/AppDataContext.tsx', import.meta.url),
    'utf8'
  );

  it('both repositories implement workspace CRUD + guards', () => {
    for (const src of [web, sqlite]) {
      for (const needle of [
        'createWorkspace',
        'renameWorkspace',
        'archiveWorkspace',
        'restoreWorkspace',
        'switchWorkspace',
        'archivedWorkspaceWriteError',
        'prepareBackupImportTables',
        'buildWorkspaceCategories',
        'person_id',
      ]) {
        assert.ok(src.includes(needle), needle);
      }
    }
  });

  it('context scopes every list to the active workspace', () => {
    assert.ok(context.includes('scopeSnapshotToWorkspace(fullSnapshot, activeWorkspaceId)'));
    assert.ok(context.includes('shouldShowWorkspaceSwitcher'));
    // Reminders follow the active workspace and stop when archived.
    assert.ok(context.includes('isArchivedWorkspace(household) ? []'));
  });

  it('switcher is invisible for single-workspace users in the component', () => {
    const switcher = readFileSync(
      new URL('../src/components/WorkspaceSwitcher.tsx', import.meta.url),
      'utf8'
    );
    assert.ok(switcher.includes('if (!showWorkspaceSwitcher) return null;'));
  });
});
