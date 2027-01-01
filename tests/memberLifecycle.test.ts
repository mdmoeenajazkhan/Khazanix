import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { MIGRATIONS } from '../src/db/schema';
import { BASE_IDS } from '../src/db/seedData';
import type { DatabaseSnapshot, HouseholdMember, Transaction } from '../src/types/domain';
import { auditEntryText, buildAuditEntry, normalizeAuditRow } from '../src/utils/audit';
import { actorCapabilityError } from '../src/utils/capabilities';
import { filterByScope } from '../src/utils/finance';
import {
  activeMembers,
  allMembers,
  applyOwnershipTransfer,
  authorWriteError,
  memberLifecycleError,
  memberStatusText,
  normalizeMemberRow,
  ownerInvariantError,
  pickerMembers,
  removeMemberError,
  transferOwnershipError,
} from '../src/utils/members';
import { BACKUP_SCHEMA_VERSION, buildBackupPayload, validateBackupPayload } from '../src/utils/sync';

const TS = '2027-01-01T00:00:00.000Z';

function member(patch: Partial<HouseholdMember>): HouseholdMember {
  return {
    id: 'm-1',
    household_id: 'local-household',
    created_by: BASE_IDS.memberOwner,
    updated_at: TS,
    is_deleted: 0,
    visibility: 'shared',
    display_name: 'Member',
    member_label: '',
    is_placeholder: 1,
    role: 'member',
    status: 'active',
    status_changed_at: null,
    color: '#0F766E',
    joined_at: TS,
    auth_user_id: null,
    submits_to_member_id: null,
    ...patch,
  };
}

const owner = member({ id: 'm-owner', display_name: 'Owner', role: 'owner', is_placeholder: 0 });
const admin = member({ id: 'm-admin', display_name: 'Admin', role: 'admin' });
const plain = member({ id: 'm-plain', display_name: 'Plain', role: 'member' });
const viewer = member({ id: 'm-viewer', display_name: 'Viewer', role: 'viewer' });
const household = [owner, admin, plain, viewer];

describe('#40 lifecycle transitions', () => {
  it('owner/admin may deactivate; member/viewer may not', () => {
    assert.equal(memberLifecycleError(household, owner.id, plain.id, 'deactivate'), null);
    assert.equal(memberLifecycleError(household, admin.id, plain.id, 'deactivate'), null);
    assert.match(memberLifecycleError(household, plain.id, admin.id, 'deactivate')!, /owner or an admin/);
    assert.match(memberLifecycleError(household, viewer.id, plain.id, 'deactivate')!, /owner or an admin/);
  });

  it('owner cannot be deactivated, removed or leave before transfer', () => {
    assert.match(memberLifecycleError(household, admin.id, owner.id, 'deactivate')!, /Transfer ownership first/);
    assert.match(removeMemberError(household, admin.id, owner.id)!, /Transfer ownership first/);
    assert.match(memberLifecycleError(household, owner.id, owner.id, 'leave')!, /Transfer ownership before leaving/);
  });

  it('leave is self-only; inactive member may leave; left cannot leave again', () => {
    assert.equal(memberLifecycleError(household, plain.id, plain.id, 'leave'), null);
    assert.match(memberLifecycleError(household, admin.id, plain.id, 'leave')!, /only the member themself/i);
    const inactive = { ...plain, status: 'inactive' as const };
    assert.equal(memberLifecycleError([owner, inactive], plain.id, plain.id, 'leave'), null);
    const left = { ...plain, status: 'left' as const, is_deleted: 1 as const };
    assert.match(memberLifecycleError([owner, left], plain.id, plain.id, 'leave')!, /already left/);
  });

  it('reactivate works from inactive/left/removed, not from active', () => {
    for (const status of ['inactive', 'left', 'removed'] as const) {
      const target = { ...plain, status, is_deleted: status === 'inactive' ? 0 as const : 1 as const };
      assert.equal(memberLifecycleError([owner, target], owner.id, plain.id, 'reactivate'), null, status);
    }
    assert.match(memberLifecycleError(household, owner.id, plain.id, 'reactivate')!, /already active/);
    assert.match(memberLifecycleError(household, viewer.id, plain.id, 'reactivate')!, /owner or an admin/);
  });

  it('cross-workspace lifecycle is refused', () => {
    const other = member({ id: 'm-other', household_id: 'ws-2', display_name: 'Other' });
    assert.match(
      memberLifecycleError([...household, other], owner.id, other.id, 'deactivate')!,
      /not in this workspace/
    );
  });
});

describe('#40 inactive exclusion + retention', () => {
  const inactive = { ...plain, status: 'inactive' as const };
  const left = { ...viewer, status: 'left' as const, is_deleted: 1 as const };
  const members = [owner, admin, inactive, left];

  it('inactive/left are excluded from pickers, scopes and authoring', () => {
    assert.deepEqual(pickerMembers(members).map((m) => m.id), [owner.id, admin.id]);
    assert.deepEqual(activeMembers(members).map((m) => m.id), [owner.id, admin.id]);
    assert.match(authorWriteError(members, plain.id)!, /Choose a household member/);
    assert.match(actorCapabilityError(members, plain.id, 'add_entry')!, /Choose a household member/);
  });

  it('Settings list keeps everyone, active first, with plain status text', () => {
    assert.deepEqual(allMembers(members).map((m) => m.id), [owner.id, admin.id, plain.id, viewer.id]);
    assert.equal(memberStatusText(inactive), 'Inactive');
    assert.equal(memberStatusText(left), 'Left');
  });

  it('removed member: shared stays attributed, private hidden everywhere else', () => {
    const tx = (patch: Partial<Transaction>): Transaction => ({
      id: 'tx-1', household_id: 'local-household', created_by: plain.id,
      updated_at: TS, is_deleted: 0, visibility: 'shared',
      account_id: 'acc-1', category_id: 'cat-1', type: 'expense', amount: 100,
      occurred_at: '2027-01-01', title: 'Groceries', notes: null,
      trip_tag: null, renewal_id: null, is_sample: 0, ...patch,
    });
    const shared = tx({ id: 'tx-shared' });
    const priv = tx({ id: 'tx-private', visibility: 'private', title: 'Private' });
    // Combined (the only scope left once Plain is removed) hides private.
    assert.deepEqual(filterByScope([shared, priv], 'combined').map((t) => t.id), ['tx-shared']);
    // Another member's scope also hides it; attribution row itself remains.
    assert.deepEqual(filterByScope([shared, priv], owner.id).map((t) => t.id), []);
    assert.equal(shared.created_by, plain.id);
  });
});

describe('#40 ownership transfer', () => {
  it('only owner, only to an active same-workspace member', () => {
    assert.equal(transferOwnershipError(household, owner.id, admin.id), null);
    assert.match(transferOwnershipError(household, admin.id, plain.id)!, /Only the owner/);
    assert.match(transferOwnershipError(household, owner.id, owner.id)!, /already the owner/);
    const inactive = { ...plain, status: 'inactive' as const };
    assert.match(transferOwnershipError([owner, inactive], owner.id, plain.id)!, /active member/);
    const other = member({ id: 'm-other', household_id: 'ws-2' });
    assert.match(transferOwnershipError([...household, other], owner.id, other.id)!, /same workspace|in this workspace/);
  });

  it('exactly one owner before and after; old owner becomes admin', () => {
    assert.equal(ownerInvariantError(household), null);
    const next = applyOwnershipTransfer(household, owner.id, viewer.id, TS);
    assert.equal(ownerInvariantError(next), null);
    assert.equal(next.find((m) => m.role === 'owner')?.id, viewer.id);
    assert.equal(next.find((m) => m.id === owner.id)?.role, 'admin');
    assert.equal(next.find((m) => m.id === viewer.id)?.is_placeholder, 0);
    // After transfer the old owner may leave; the new owner may not.
    assert.equal(memberLifecycleError(next, owner.id, owner.id, 'leave'), null);
    assert.match(memberLifecycleError(next, viewer.id, viewer.id, 'leave')!, /Transfer ownership/);
  });

  it('an inactive owner breaks the invariant (must transfer first)', () => {
    const bad = [{ ...owner, status: 'inactive' as const }, admin];
    assert.match(ownerInvariantError(bad)!, /active owner/);
  });
});

describe('#40 backup v10 + older imports', () => {
  function snapshot(members: HouseholdMember[]): DatabaseSnapshot {
    return {
      households: [{
        id: 'local-household', household_id: 'local-household', created_by: owner.id,
        updated_at: TS, is_deleted: 0, visibility: 'shared',
        name: 'Home', currency_code: 'INR', currency_symbol: '₹',
        workspace_type: 'household', icon: 'home-outline', status: 'active', archived_at: null,
      }],
      household_members: members,
      accounts: [], categories: [], transactions: [], recurring_renewals: [],
      attachments: [], category_budgets: [], recurring_templates: [],
      savings_goals: [], goal_contributions: [], wealth_items: [],
      net_worth_snapshots: [], audit_log: [],
    };
  }

  it('lifecycle statuses round-trip through backup v10', () => {
    const members = [
      owner,
      { ...plain, status: 'inactive' as const, status_changed_at: TS },
      { ...viewer, status: 'left' as const, is_deleted: 1 as const, status_changed_at: TS },
    ];
    const payload = buildBackupPayload(snapshot(members), '0.2.0');
    assert.equal(payload.schema_version, 10);
    assert.equal(BACKUP_SCHEMA_VERSION, 10);
    const imported = validateBackupPayload(JSON.parse(JSON.stringify(payload)));
    const byId = new Map(imported.tables.household_members.map((m) => [m.id, m]));
    assert.equal(byId.get(plain.id)?.status, 'inactive');
    assert.equal(byId.get(plain.id)?.is_deleted, 0);
    assert.equal(byId.get(viewer.id)?.status, 'left');
    assert.equal(byId.get(viewer.id)?.is_deleted, 1);
    assert.equal(byId.get(viewer.id)?.status_changed_at, TS);
  });

  it('v9 backup (active/removed only) still imports', () => {
    const payload = buildBackupPayload(snapshot([owner, plain]), '0.2.0');
    const v9 = { ...payload, schema_version: 9 };
    const imported = validateBackupPayload(JSON.parse(JSON.stringify(v9)));
    assert.equal(imported.schema_version, 10);
    assert.equal(imported.tables.household_members.length, 2);
  });

  it('normalize fills status_changed_at and soft-delete flag', () => {
    const left = normalizeMemberRow({ ...plain, status: 'left', is_deleted: 0 });
    assert.equal(left.is_deleted, 1);
    assert.equal(left.status_changed_at, null);
    const inactive = normalizeMemberRow({ ...plain, status: 'inactive', is_deleted: 1 });
    assert.equal(inactive.status, 'inactive');
    assert.equal(inactive.is_deleted, 0);
  });

  it('lifecycle audit actions survive normalize + render plainly', () => {
    for (const action of ['member_deactivated', 'member_reactivated', 'member_left', 'ownership_transferred'] as const) {
      const entry = buildAuditEntry({
        id: `a-${action}`, workspaceId: 'local-household', actorId: owner.id,
        action, targetType: 'member', targetId: plain.id, at: TS,
      });
      assert.equal(normalizeAuditRow(entry)?.action, action);
      assert.ok(auditEntryText(entry, (id) => id).length > 0);
    }
  });
});

describe('#40 schema v10 migration (node:sqlite)', () => {
  it('v9 -> v10 widens status/audit checks, rows preserved', (t) => {
    let DatabaseSync: new (path: string) => {
      exec: (sql: string) => void;
      prepare: (sql: string) => {
        all: (...args: unknown[]) => Record<string, unknown>[];
        get: (...args: unknown[]) => Record<string, unknown>;
      };
    };
    try {
      DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync;
    } catch {
      t.skip('node:sqlite unavailable in this Node version');
      return;
    }
    const db = new DatabaseSync(':memory:');
    for (const migration of MIGRATIONS.filter((m) => m.version <= 9)) {
      db.exec(migration.sql);
    }
    db.exec(`
      INSERT INTO households (id, household_id, created_by, updated_at, name)
        VALUES ('local-household', 'local-household', 'm-owner', '${TS}', 'Home');
      INSERT INTO household_members
        (id, household_id, created_by, updated_at, display_name, role, joined_at)
        VALUES ('m-owner', 'local-household', 'm-owner', '${TS}', 'Owner', 'owner', '${TS}'),
               ('m-plain', 'local-household', 'm-owner', '${TS}', 'Plain', 'member', '${TS}');
      INSERT INTO audit_log (id, household_id, created_by, updated_at, action, target_type)
        VALUES ('a1', 'local-household', 'm-owner', '${TS}', 'member_added', 'member');
    `);
    db.exec(MIGRATIONS.find((m) => m.version === 10)!.sql);
    assert.equal(MIGRATIONS[MIGRATIONS.length - 1].version, 10);

    const rows = db.prepare('SELECT id, status, status_changed_at FROM household_members ORDER BY id').all();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].status_changed_at, null);
    // New statuses + audit actions are accepted now.
    db.exec(`UPDATE household_members SET status = 'inactive', status_changed_at = '${TS}' WHERE id = 'm-plain';`);
    db.exec(`INSERT INTO audit_log (id, household_id, created_by, updated_at, action, target_type)
      VALUES ('a2', 'local-household', 'm-owner', '${TS}', 'member_deactivated', 'member');`);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, 2);
    assert.equal(
      db.prepare("SELECT status FROM household_members WHERE id = 'm-plain'").get().status,
      'inactive'
    );
  });
});
