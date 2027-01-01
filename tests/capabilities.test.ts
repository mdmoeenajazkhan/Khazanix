import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { MIGRATIONS } from '../src/db/schema';
import { BASE_IDS, buildBaseCatalog } from '../src/db/seedData';
import type {
  AuditLogEntry,
  DatabaseSnapshot,
  HouseholdMember,
  MemberRole,
  Transaction,
} from '../src/types/domain';
import {
  auditEntryText,
  buildAuditEntry,
  mergeAuditLog,
  visibleAuditLog,
} from '../src/utils/audit';
import {
  actorCapabilityError,
  approverError,
  CAPABILITY_ACTIONS,
  CAPABILITY_MATRIX,
  hasCapability,
  rowWriteError,
  scopedRecordWriteError,
  type CapabilityAction,
} from '../src/utils/capabilities';
import { filterByScope } from '../src/utils/finance';
import {
  addMemberError,
  canManageMembers,
  canWrite,
  updateMemberError,
} from '../src/utils/members';
import {
  BACKUP_SCHEMA_VERSION,
  buildBackupPayload,
  validateBackupPayload,
} from '../src/utils/sync';
import { prepareBackupImportTables } from '../src/utils/workspaces';

const TS = '2026-12-30T00:00:00.000Z';
const WS = 'local-household';

function member(patch: Partial<HouseholdMember>): HouseholdMember {
  return {
    id: 'm-1',
    household_id: WS,
    created_by: BASE_IDS.memberOwner,
    updated_at: TS,
    is_deleted: 0,
    visibility: 'shared',
    display_name: 'Member',
    member_label: '',
    is_placeholder: 1,
    role: 'member',
    status: 'active',
    color: '#0F766E',
    joined_at: TS,
    auth_user_id: null,
    submits_to_member_id: null,
    ...patch,
  };
}

const owner = member({ id: 'm-owner', display_name: 'Owner', role: 'owner', is_placeholder: 0 });
const admin = member({ id: 'm-admin', display_name: 'Admin', role: 'admin', is_placeholder: 0 });
const plain = member({ id: 'm-plain', display_name: 'Plain', role: 'member', is_placeholder: 0 });
const viewer = member({ id: 'm-viewer', display_name: 'Viewer', role: 'viewer', is_placeholder: 0 });
const placeholder = member({ id: 'm-kid', display_name: 'Kid', role: 'member' });
const members = [owner, admin, plain, viewer, placeholder];
const byRole: Record<MemberRole, HouseholdMember> = {
  owner,
  admin,
  member: plain,
  viewer,
};

describe('#36 capability matrix (role x action, exhaustive)', () => {
  // The documented matrix: every role x every action is pinned here so a
  // silent widening/narrowing fails the suite.
  const expected: Record<MemberRole, CapabilityAction[]> = {
    owner: [...CAPABILITY_ACTIONS],
    admin: CAPABILITY_ACTIONS.filter((a) => a !== 'transfer_ownership'),
    member: [
      'add_entry',
      'edit_own_entry',
      'edit_shared_entry',
      'delete_own_entry',
      'delete_shared_entry',
      'export_backup',
      'import_entries',
      'manage_budgets_goals',
    ],
    viewer: [],
  };

  for (const role of Object.keys(expected) as MemberRole[]) {
    it(`${role} holds exactly its documented capabilities`, () => {
      for (const action of CAPABILITY_ACTIONS) {
        assert.equal(
          hasCapability(role, action),
          expected[role].includes(action),
          `${role} / ${action}`
        );
        assert.equal(CAPABILITY_MATRIX[role][action], expected[role].includes(action));
        // Repository guard agrees with the matrix for an active member.
        const error = actorCapabilityError(members, byRole[role].id, action, WS);
        assert.equal(error === null, expected[role].includes(action), `${role} guard / ${action}`);
      }
    });
  }

  it('viewer is read-only for everything, with a plain reason', () => {
    for (const action of CAPABILITY_ACTIONS) {
      const error = actorCapabilityError(members, viewer.id, action, WS);
      assert.ok(error && error.includes('viewer'), action);
    }
    assert.equal(canWrite('viewer'), false);
    assert.equal(canWrite('member'), true);
    assert.equal(canManageMembers('admin'), true);
    assert.equal(canManageMembers('member'), false);
  });

  it('unknown, removed and cross-workspace actors are refused', () => {
    assert.ok(actorCapabilityError(members, 'nobody', 'add_entry', WS));
    const removed = member({ id: 'm-gone', role: 'admin', status: 'removed', is_deleted: 1 });
    assert.ok(actorCapabilityError([...members, removed], removed.id, 'add_entry', WS));
    assert.ok(actorCapabilityError(members, owner.id, 'add_entry', 'other-workspace'));
    assert.equal(hasCapability(undefined, 'add_entry'), false);
  });
});

describe('#36 row edit/delete policy (own vs shared vs private)', () => {
  const sharedByPlain = { created_by: plain.id, household_id: WS, visibility: 'shared' as const };
  const privateByPlain = { created_by: plain.id, household_id: WS, visibility: 'private' as const };

  it('member edits/deletes own and shared rows (household flow preserved)', () => {
    for (const verb of ['edit', 'delete'] as const) {
      assert.equal(rowWriteError(members, plain.id, sharedByPlain, verb), null);
      assert.equal(rowWriteError(members, admin.id, sharedByPlain, verb), null);
      assert.equal(rowWriteError(members, owner.id, sharedByPlain, verb), null);
      // Another member may fix a shared entry, as before #36.
      const other = member({ id: 'm-other', role: 'member' });
      assert.equal(rowWriteError([...members, other], other.id, sharedByPlain, verb), null);
    }
  });

  it('viewer cannot edit or delete any row, even their own', () => {
    const ownShared = { created_by: viewer.id, household_id: WS, visibility: 'shared' as const };
    for (const verb of ['edit', 'delete'] as const) {
      assert.ok(rowWriteError(members, viewer.id, ownShared, verb));
      assert.ok(rowWriteError(members, viewer.id, sharedByPlain, verb));
    }
  });

  it('private rows are creator-only for every role incl. owner/admin', () => {
    for (const verb of ['edit', 'delete'] as const) {
      assert.equal(rowWriteError(members, plain.id, privateByPlain, verb), null);
      assert.ok(rowWriteError(members, owner.id, privateByPlain, verb)?.includes('private'));
      assert.ok(rowWriteError(members, admin.id, privateByPlain, verb)?.includes('private'));
      assert.ok(rowWriteError(members, viewer.id, privateByPlain, verb));
    }
  });

  it('private entries stay invisible to owner/admin in Combined and their scopes', () => {
    const tx = (patch: Partial<Transaction>): Transaction => ({
      id: 'tx-1', household_id: WS, created_by: plain.id, updated_at: TS,
      is_deleted: 0, visibility: 'private', account_id: 'a', category_id: 'c',
      type: 'expense', amount: 10, occurred_at: '2026-12-01', title: 'Secret',
      notes: null, trip_tag: null, renewal_id: null, is_sample: 0, ...patch,
    });
    const rows = [tx({}), tx({ id: 'tx-2', visibility: 'shared' })];
    // Combined shows shared only; another member's scope shows only
    // their own entries — the private row appears in neither.
    assert.deepEqual(filterByScope(rows, 'combined').map((r) => r.id), ['tx-2']);
    for (const scope of [owner.id, admin.id, viewer.id]) {
      assert.deepEqual(filterByScope(rows, scope), [], scope);
    }
    assert.equal(filterByScope(rows, plain.id).length, 2);
  });
});

describe('#36 scoped budgets/goals policy', () => {
  it('household records: member and above; viewer refused', () => {
    for (const role of ['owner', 'admin', 'member'] as MemberRole[]) {
      assert.equal(scopedRecordWriteError(members, byRole[role].id, null, 'budgets'), null);
    }
    assert.ok(scopedRecordWriteError(members, viewer.id, null, 'budgets'));
  });

  it('personal records: own only, except placeholder setup by owner/admin', () => {
    assert.equal(scopedRecordWriteError(members, plain.id, plain.id, 'goals'), null);
    assert.ok(scopedRecordWriteError(members, plain.id, admin.id, 'goals'));
    assert.ok(scopedRecordWriteError(members, admin.id, plain.id, 'goals'));
    // Placeholder (no login yet): owner/admin may set up, member may not.
    assert.equal(scopedRecordWriteError(members, admin.id, placeholder.id, 'goals'), null);
    assert.equal(scopedRecordWriteError(members, owner.id, placeholder.id, 'goals'), null);
    assert.ok(scopedRecordWriteError(members, plain.id, placeholder.id, 'goals'));
  });
});

describe('#36 approver pointer validation', () => {
  const a = member({ id: 'm-a', submits_to_member_id: 'm-b' });
  const b = member({ id: 'm-b', submits_to_member_id: 'm-c' });
  const c = member({ id: 'm-c' });
  const chain = [owner, a, b, c];

  it('accepts same-workspace approver and clearing it', () => {
    assert.equal(approverError(chain, 'm-owner', 'm-a', WS), null);
    assert.equal(approverError(chain, 'm-a', null, WS), null);
    assert.equal(approverError(chain, 'm-new', 'm-a', WS), null);
  });

  it('rejects self, cycles, removed and cross-workspace approvers', () => {
    assert.ok(approverError(chain, 'm-a', 'm-a', WS)?.includes('themself'));
    // a submits to b, b submits to c; c submitting to a is a circle.
    assert.ok(approverError(chain, 'm-c', 'm-a', WS)?.includes('circle'));
    assert.ok(approverError(chain, 'm-b', 'm-a', WS)?.includes('circle'));
    const removed = member({ id: 'm-gone', status: 'removed', is_deleted: 1 });
    assert.ok(approverError([...chain, removed], 'm-a', 'm-gone', WS));
    const elsewhere = member({ id: 'm-x', household_id: 'other' });
    assert.ok(approverError([...chain, elsewhere], 'm-a', 'm-x', WS)?.includes('same workspace'));
  });

  it('member add/update validation carries the approver checks', () => {
    assert.ok(addMemberError(members, plain.id, 'New', 'member')); // member cannot manage
    assert.equal(
      addMemberError(members, admin.id, 'New', 'member', '', admin.id, 'm-new'),
      null
    );
    assert.ok(addMemberError(members, admin.id, 'New', 'member', '', 'm-new', 'm-new'));
    assert.ok(
      updateMemberError(chain, owner.id, 'm-c', { submits_to_member_id: 'm-a' })
    );
    assert.equal(
      updateMemberError(chain, owner.id, 'm-a', { submits_to_member_id: null }),
      null
    );
  });
});

describe('#36 audit log (append-only, privacy, visibility)', () => {
  const entry = (patch: Partial<AuditLogEntry>): AuditLogEntry => ({
    ...buildAuditEntry({
      id: 'audit-1', workspaceId: WS, actorId: admin.id,
      action: 'member_added', targetType: 'member', targetId: plain.id,
      detail: 'member', at: TS,
    }),
    ...patch,
  });

  it('builds sync-metadata rows with actor and no entry content', () => {
    const row = entry({});
    assert.equal(row.household_id, WS);
    assert.equal(row.created_by, admin.id);
    assert.equal(row.is_deleted, 0);
    assert.equal(row.visibility, 'shared');
    assert.ok(!('amount' in row) && !('title' in row));
  });

  it('merge is union-only: import can add history, never rewrite/remove', () => {
    const local = [entry({})];
    const incoming = [
      entry({ detail: 'admin' }), // same id, tampered detail: ignored
      entry({ id: 'audit-2', action: 'backup_exported', target_type: 'backup', target_id: null }),
      entry({ id: 'audit-3', is_deleted: 1 }), // tombstone never honoured
    ];
    const merged = mergeAuditLog(local, incoming);
    assert.equal(merged.length, 3);
    assert.equal(merged.find((r) => r.id === 'audit-1')?.detail, 'member');
    assert.equal(merged.find((r) => r.id === 'audit-3')?.is_deleted, 0);
    assert.deepEqual(mergeAuditLog([], []), []);
  });

  it('only owner/admin of that workspace can see the log', () => {
    const rows = [entry({}), entry({ id: 'audit-9', household_id: 'other' })];
    assert.equal(visibleAuditLog(rows, owner, WS).length, 1);
    assert.equal(visibleAuditLog(rows, admin, WS).length, 1);
    assert.deepEqual(visibleAuditLog(rows, plain, WS), []);
    assert.deepEqual(visibleAuditLog(rows, viewer, WS), []);
    assert.deepEqual(visibleAuditLog(rows, owner, 'other'), []);
  });

  it('plain-language text names actor, target and change', () => {
    const nameOf = (id: string) =>
      members.find((m) => m.id === id)?.display_name ?? 'Former member';
    assert.equal(auditEntryText(entry({}), nameOf), 'Admin added Plain as member');
    assert.equal(
      auditEntryText(
        entry({ action: 'member_role_changed', detail: 'member to admin' }),
        nameOf
      ),
      "Admin changed Plain's role (member to admin)"
    );
    assert.equal(
      auditEntryText(
        entry({ action: 'backup_exported', target_type: 'backup', target_id: null, detail: 'all workspaces, encrypted' }),
        nameOf
      ),
      'Admin exported a backup (all workspaces, encrypted)'
    );
  });
});

function snapshotWithAudit(): DatabaseSnapshot {
  const base = buildBaseCatalog(TS);
  return {
    ...base,
    household_members: [
      { ...base.household_members[0], submits_to_member_id: null },
      member({ id: 'm-plain', display_name: 'Plain', submits_to_member_id: BASE_IDS.memberOwner }),
    ],
    accounts: [], transactions: [], recurring_renewals: [], attachments: [],
    category_budgets: [], recurring_templates: [], savings_goals: [],
    goal_contributions: [], wealth_items: [], net_worth_snapshots: [],
    audit_log: [
      buildAuditEntry({
        id: 'audit-1', workspaceId: WS, actorId: BASE_IDS.memberOwner,
        action: 'member_added', targetType: 'member', targetId: 'm-plain',
        detail: 'member', at: TS,
      }),
    ],
  };
}

describe('#36 backup v9 + older imports', () => {
  it('audit log and approver round-trip in a v9 backup', () => {
    assert.equal(BACKUP_SCHEMA_VERSION, 10);
    const payload = buildBackupPayload(snapshotWithAudit(), '0.2.0', WS, 'all');
    assert.equal(payload.schema_version, 10);
    const validated = validateBackupPayload(JSON.parse(JSON.stringify(payload)));
    assert.equal(validated.tables.audit_log.length, 1);
    assert.equal(validated.tables.audit_log[0].action, 'member_added');
    assert.equal(
      validated.tables.household_members.find((m) => m.id === 'm-plain')
        ?.submits_to_member_id,
      BASE_IDS.memberOwner
    );
  });

  it('v8 backup imports with empty audit log and null approver', () => {
    const v8 = JSON.parse(
      JSON.stringify(buildBackupPayload(snapshotWithAudit(), '0.2.0', WS, 'all'))
    );
    v8.schema_version = 8;
    delete v8.tables.audit_log;
    for (const m of v8.tables.household_members) delete m.submits_to_member_id;
    const validated = validateBackupPayload(v8);
    assert.equal(validated.schema_version, 10);
    assert.deepEqual(validated.tables.audit_log, []);
    for (const m of validated.tables.household_members) {
      assert.equal(m.submits_to_member_id, null);
    }
  });

  it('single-workspace import remaps approver and audit target ids', () => {
    const payload = buildBackupPayload(snapshotWithAudit(), '0.2.0', WS, 'workspace');
    const local = snapshotWithAudit();
    local.households = [
      { ...local.households[0], id: 'ws-2', household_id: 'ws-2' },
    ];
    const { tables, remapped } = prepareBackupImportTables({
      payload, local, targetWorkspaceId: 'ws-2',
    });
    assert.equal(remapped, true);
    const plainImported = tables.household_members.find(
      (m) => m.display_name === 'Plain'
    )!;
    const ownerImported = tables.household_members.find((m) => m.role === 'admin') ??
      tables.household_members.find((m) => m.id !== plainImported.id)!;
    // Approver pointer follows the remapped owner id (demoted to admin).
    assert.equal(plainImported.submits_to_member_id, ownerImported.id);
    assert.equal(tables.audit_log[0].household_id, 'ws-2');
    assert.equal(tables.audit_log[0].target_id, plainImported.id);
  });
});

describe('#36 schema v9 migration (node:sqlite)', () => {
  it('v8 -> v9 adds audit_log + approver column, rows preserved', (t) => {
    let DatabaseSync: new (path: string) => {
      exec: (sql: string) => void;
      prepare: (sql: string) => { all: (...args: unknown[]) => Record<string, unknown>[]; get: (...args: unknown[]) => Record<string, unknown> };
    };
    try {
      DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync;
    } catch {
      t.skip('node:sqlite unavailable in this Node version');
      return;
    }
    const db = new DatabaseSync(':memory:');
    for (const migration of MIGRATIONS.filter((m) => m.version <= 8)) {
      db.exec(migration.sql);
    }
    db.exec(`
      INSERT INTO households (id, household_id, created_by, updated_at, name)
        VALUES ('local-household', 'local-household', 'm-owner', '${TS}', 'Home');
      INSERT INTO household_members
        (id, household_id, created_by, updated_at, display_name, role, joined_at)
        VALUES ('m-owner', 'local-household', 'm-owner', '${TS}', 'Owner', 'owner', '${TS}');
    `);
    const v9 = MIGRATIONS.find((m) => m.version === 9)!;
    db.exec(v9.sql);
    assert.equal(MIGRATIONS[MIGRATIONS.length - 1].version, 10);

    const memberRow = db
      .prepare('SELECT display_name, submits_to_member_id FROM household_members WHERE id = ?')
      .get('m-owner');
    assert.equal(memberRow.display_name, 'Owner');
    assert.equal(memberRow.submits_to_member_id, null);

    const columns = db
      .prepare("SELECT name FROM pragma_table_info('audit_log')")
      .all()
      .map((r) => r.name);
    for (const col of [
      'id', 'household_id', 'created_by', 'updated_at', 'is_deleted',
      'visibility', 'action', 'target_type', 'target_id', 'detail',
    ]) {
      assert.ok(columns.includes(col), col);
    }
    db.exec(`
      INSERT INTO audit_log (id, household_id, created_by, updated_at, action, target_type)
        VALUES ('a1', 'local-household', 'm-owner', '${TS}', 'member_added', 'member');
    `);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n,
      1
    );
    // Unknown actions are rejected by the CHECK constraint.
    assert.throws(() =>
      db.exec(`
        INSERT INTO audit_log (id, household_id, created_by, updated_at, action, target_type)
          VALUES ('a2', 'local-household', 'm-owner', '${TS}', 'entry_amount_leaked', 'member');
      `)
    );
  });
});

describe('#36 repository enforcement parity (both implementations)', () => {
  const web = readFileSync(new URL('../src/db/webRepository.ts', import.meta.url), 'utf8');
  const sqlite = readFileSync(
    new URL('../src/db/sqliteRepository.ts', import.meta.url),
    'utf8'
  );

  it('both repositories guard every write path with the matrix', () => {
    for (const [name, source] of [['web', web], ['sqlite', sqlite]] as const) {
      for (const needle of [
        'actorCapabilityError',
        'rowWriteError',
        'scopedRecordWriteError',
        "'import_backup'",
        "'export_backup'",
        "'manage_sample_data'",
        "'manage_budgets_goals'",
        'assertRowCapability',
      ]) {
        assert.ok(source.includes(needle), `${name} missing ${needle}`);
      }
      // Edit/delete of entries, renewals and vault items take an actor.
      for (const fn of [
        'softDeleteTransaction(id: string, actorId: MemberId)',
        'restoreTransaction(id: string, actorId: MemberId)',
        'softDeleteRenewal(id: string, actorId: MemberId)',
        'softDeleteAttachment(id: string, actorId: MemberId)',
        'recordExport',
        'loadSampleData(actorId: MemberId)',
        'clearSampleData(actorId: MemberId)',
      ]) {
        assert.ok(source.includes(fn), `${name} missing ${fn}`);
      }
    }
  });

  it('both repositories append audit rows and never update/delete them', () => {
    for (const [name, source] of [['web', web], ['sqlite', sqlite]] as const) {
      for (const action of [
        'member_added',
        'member_role_changed',
        'member_removed',
        'member_approver_changed',
        'workspace_created',
        'workspace_archived',
        'workspace_restored',
        'backup_exported',
        'backup_imported',
      ]) {
        assert.ok(source.includes(`'${action}'`), `${name} missing audit ${action}`);
      }
      assert.ok(!/UPDATE audit_log|DELETE FROM audit_log/.test(source), name);
      assert.ok(source.includes('mergeAuditLog'), `${name} append-only import merge`);
      assert.ok(source.includes('submits_to_member_id'), `${name} approver column`);
    }
  });
});
