import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { MIGRATIONS } from '../src/db/schema';
import { BASE_IDS, buildBaseCatalog, buildSampleData } from '../src/db/seedData';
import type { DatabaseSnapshot, HouseholdMember, Transaction } from '../src/types/domain';
import { filterByScope } from '../src/utils/finance';
import {
  addMemberError,
  authorWriteError,
  canManageMembers,
  canWrite,
  migrateLegacyPreferences,
  migrateLegacySnapshot,
  ownerInvariantError,
  removeMemberError,
  updateMemberError,
} from '../src/utils/members';
import { serializeTransactionsToCsv, validateBackupPayload } from '../src/utils/sync';

const TS = '2026-12-30T00:00:00.000Z';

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
    color: '#0F766E',
    joined_at: TS,
    auth_user_id: null,
    ...patch,
  };
}

const owner = member({ id: BASE_IDS.memberOwner, display_name: 'Md', role: 'owner' });
const admin = member({ id: 'm-admin', display_name: 'Admin', role: 'admin' });
const plain = member({ id: 'm-plain', display_name: 'Plain', role: 'member' });
const viewer = member({ id: 'm-viewer', display_name: 'Viewer', role: 'viewer' });
const household = [owner, admin, plain, viewer];

/** Pre-M1 (v0.2.0) snapshot shape: me/spouse keys, partner role. */
function legacySnapshot(): DatabaseSnapshot {
  const row = (id: string, created_by: string) => ({
    id,
    household_id: 'local-household',
    created_by,
    updated_at: TS,
    is_deleted: 0 as const,
    visibility: 'shared' as const,
  });
  return {
    households: [
      { ...row('local-household', 'me'), name: 'Khan Family', currency_code: 'INR', currency_symbol: '₹' },
    ],
    household_members: [
      { ...row(BASE_IDS.memberOwner, 'me'), member_key: 'me', display_name: 'Md', role: 'owner' },
      { ...row(BASE_IDS.memberSecond, 'me'), member_key: 'spouse', display_name: 'Aisha', role: 'partner' },
    ],
    accounts: [
      {
        ...row('acc-1', 'spouse'), name: 'Bank', type: 'bank', institution: null,
        opening_balance: 1000, last4: null, is_sample: 0,
      },
    ],
    categories: [],
    transactions: [
      {
        ...row('tx-me', 'me'), account_id: 'acc-1', category_id: 'cat-1', type: 'expense',
        amount: 100, occurred_at: '2026-12-01', title: 'Mine', notes: null,
        trip_tag: null, renewal_id: null, is_sample: 0,
      },
      {
        ...row('tx-sp', 'spouse'), account_id: 'acc-1', category_id: 'cat-1', type: 'expense',
        amount: 200, occurred_at: '2026-12-02', title: 'Hers', notes: null,
        trip_tag: null, renewal_id: null, is_sample: 0,
      },
    ],
    recurring_renewals: [],
    attachments: [],
  } as unknown as DatabaseSnapshot;
}

describe('M1 legacy migration (web snapshot / v1 backup shape)', () => {
  it('maps me->owner id, spouse->second id, partner->member, keeps names', () => {
    const { snapshot, changed } = migrateLegacySnapshot(legacySnapshot());
    assert.equal(changed, true);
    const [m1, m2] = snapshot.household_members;
    assert.equal(m1.display_name, 'Md');
    assert.equal(m1.role, 'owner');
    assert.equal(m2.display_name, 'Aisha');
    assert.equal(m2.role, 'member'); // D-4: normal member, no spouse semantics
    assert.equal(m2.status, 'active');
    assert.ok(m2.color);
    assert.equal(m2.auth_user_id, null);
    assert.equal((m2 as unknown as Record<string, unknown>).member_key, undefined);
    assert.equal(snapshot.households[0].created_by, BASE_IDS.memberOwner);
    assert.equal(snapshot.accounts[0].created_by, BASE_IDS.memberSecond);
    assert.equal(snapshot.transactions[0].created_by, BASE_IDS.memberOwner);
    assert.equal(snapshot.transactions[1].created_by, BASE_IDS.memberSecond);
    assert.equal(ownerInvariantError(snapshot.household_members), null);
  });

  it('is idempotent on an already-migrated snapshot', () => {
    const once = migrateLegacySnapshot(legacySnapshot()).snapshot;
    const twice = migrateLegacySnapshot(once);
    assert.equal(twice.changed, false);
    assert.deepEqual(twice.snapshot, once);
  });

  it('migrates active_member_key preference to active_member_id', () => {
    assert.equal(
      migrateLegacyPreferences({ active_member_key: 'spouse' } as never).active_member_id,
      BASE_IDS.memberSecond
    );
    assert.equal(
      migrateLegacyPreferences({ active_member_key: 'me' } as never).active_member_id,
      BASE_IDS.memberOwner
    );
    const kept = migrateLegacyPreferences({ active_member_id: 'm-plain' });
    assert.equal(kept.active_member_id, 'm-plain');
  });

  it('fresh base catalog has exactly one member: the owner', () => {
    const base = buildBaseCatalog(TS);
    assert.equal(base.household_members.length, 1);
    assert.equal(base.household_members[0].role, 'owner');
    assert.equal(base.households[0].created_by, BASE_IDS.memberOwner);
    assert.ok(base.categories.every((c) => c.created_by === BASE_IDS.memberOwner));
  });

  it('sample data attributes second-member rows to the given member', () => {
    const sample = buildSampleData(new Date(2026, 11, 30), 'm-plain');
    const creators = new Set(sample.transactions.map((t) => t.created_by));
    assert.deepEqual([...creators].sort(), [BASE_IDS.memberOwner, 'm-plain'].sort());
  });
});

describe('M1 roles (D-2)', () => {
  it('write/manage matrix', () => {
    assert.equal(canWrite('owner'), true);
    assert.equal(canWrite('admin'), true);
    assert.equal(canWrite('member'), true);
    assert.equal(canWrite('viewer'), false);
    assert.equal(canManageMembers('owner'), true);
    assert.equal(canManageMembers('admin'), true);
    assert.equal(canManageMembers('member'), false);
    assert.equal(canManageMembers('viewer'), false);
  });

  it('only owner/admin add members; never a second owner', () => {
    assert.equal(addMemberError(household, owner.id, 'New', 'member'), null);
    assert.equal(addMemberError(household, admin.id, 'New', 'viewer'), null);
    assert.match(addMemberError(household, plain.id, 'New', 'member') ?? '', /owner or an admin/);
    assert.match(addMemberError(household, viewer.id, 'New', 'member') ?? '', /owner or an admin/);
    assert.match(addMemberError(household, owner.id, 'New', 'owner') ?? '', /already has an owner/);
    assert.match(addMemberError(household, owner.id, '  ', 'member') ?? '', /name/);
  });

  it('owner role is immutable; others can be re-roled by owner/admin', () => {
    assert.match(
      updateMemberError(household, admin.id, owner.id, { role: 'member' }) ?? '',
      /owner's role cannot be changed/
    );
    assert.match(
      updateMemberError(household, owner.id, plain.id, { role: 'owner' }) ?? '',
      /already has an owner/
    );
    assert.equal(updateMemberError(household, owner.id, plain.id, { role: 'viewer' }), null);
    assert.equal(updateMemberError(household, admin.id, plain.id, { display_name: 'Renamed' }), null);
    assert.match(
      updateMemberError(household, plain.id, plain.id, { display_name: 'Self' }) ?? '',
      /owner or an admin/
    );
  });

  it('remove rules: not owner, not last member, owner/admin only', () => {
    assert.equal(removeMemberError(household, owner.id, plain.id), null);
    assert.match(removeMemberError(household, admin.id, owner.id) ?? '', /owner cannot be removed/);
    assert.match(removeMemberError(household, plain.id, viewer.id) ?? '', /owner or an admin/);
    assert.match(removeMemberError([owner], owner.id, owner.id) ?? '', /owner cannot be removed/);
  });

  it('exactly-one-owner invariant', () => {
    assert.equal(ownerInvariantError(household), null);
    assert.match(ownerInvariantError([plain, viewer]) ?? '', /must have an active owner/);
    assert.match(
      ownerInvariantError([owner, member({ id: 'm-2', role: 'owner' })]) ?? '',
      /only one owner/
    );
    // Removed owner does not count.
    assert.match(
      ownerInvariantError([{ ...owner, is_deleted: 1, status: 'removed' }, plain]) ?? '',
      /must have an active owner/
    );
  });

  it('viewer and unknown authors cannot write', () => {
    assert.equal(authorWriteError(household, plain.id), null);
    assert.match(authorWriteError(household, viewer.id) ?? '', /viewer/);
    assert.match(authorWriteError(household, 'nobody') ?? '', /Choose a household member/);
    assert.match(
      authorWriteError([{ ...plain, is_deleted: 1, status: 'removed' }], plain.id) ?? '',
      /Choose a household member/
    );
  });
});

describe('M1 scope filtering with N members (D-7)', () => {
  const tx = (id: string, created_by: string, visibility: 'shared' | 'private'): Transaction =>
    ({
      id, household_id: 'local-household', created_by, updated_at: TS, is_deleted: 0,
      visibility, account_id: 'a', category_id: 'c', type: 'expense', amount: 1,
      occurred_at: '2026-12-01', title: id, notes: null, trip_tag: null,
      renewal_id: null, is_sample: 0,
    }) as Transaction;
  const rows = [
    tx('owner-shared', owner.id, 'shared'),
    tx('owner-private', owner.id, 'private'),
    tx('plain-shared', plain.id, 'shared'),
    tx('plain-private', plain.id, 'private'),
    tx('viewer-shared', viewer.id, 'shared'),
  ];

  it('Combined shows shared only, hiding every private entry', () => {
    assert.deepEqual(
      filterByScope(rows, 'combined').map((t) => t.id),
      ['owner-shared', 'plain-shared', 'viewer-shared']
    );
  });

  it("a member scope shows only their entries, private included", () => {
    assert.deepEqual(filterByScope(rows, plain.id).map((t) => t.id), ['plain-shared', 'plain-private']);
    assert.deepEqual(filterByScope(rows, owner.id).map((t) => t.id), ['owner-shared', 'owner-private']);
    assert.deepEqual(filterByScope(rows, viewer.id).map((t) => t.id), ['viewer-shared']);
  });
});

describe('M1 backup compatibility', () => {
  it('imports a v1 backup by mapping me/spouse to member UUIDs', () => {
    const v1 = {
      schema_version: 1,
      app_version: '0.2.0',
      exported_at: TS,
      household_id: 'local-household',
      tables: legacySnapshot(),
    };
    const validated = validateBackupPayload(JSON.parse(JSON.stringify(v1)));
    assert.equal(validated.schema_version, 10);
    assert.equal(validated.tables.transactions[1].created_by, BASE_IDS.memberSecond);
    assert.equal(validated.tables.household_members[1].role, 'member');
  });

  it('rejects a future schema_version', () => {
    assert.throws(
      () => validateBackupPayload({ schema_version: 11, tables: legacySnapshot() }),
      /Unsupported backup schema_version 11/
    );
  });

  it('CSV export names the member instead of a raw UUID', () => {
    const csv = serializeTransactionsToCsv(
      legacySnapshot().transactions.map((t) => ({
        ...t,
        created_by: BASE_IDS.memberSecond,
      })) as Transaction[],
      [],
      [],
      [member({ id: BASE_IDS.memberSecond, display_name: 'Aisha' })]
    );
    assert.match(csv, /Aisha/);
    assert.doesNotMatch(csv, new RegExp(BASE_IDS.memberSecond));
  });
});

describe('M1 SQLite migration v1 -> v2 (fixture DB)', () => {
  it('rewrites attribution, drops me/spouse CHECKs, preserves rows', (t) => {
    let DatabaseSync: typeof import('node:sqlite').DatabaseSync;
    try {
      DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync;
    } catch {
      t.skip('node:sqlite unavailable in this Node version');
      return;
    }
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(MIGRATIONS[0].sql);
    db.exec('PRAGMA user_version = 1;');
    const ins = (sql: string, ...params: (string | number | null)[]) =>
      db.prepare(sql).run(...params);
    ins(
      `INSERT INTO households VALUES ('local-household','local-household','me',?,0,'shared','Khan Family','INR','₹')`,
      TS
    );
    ins(
      `INSERT INTO household_members VALUES (?,?, 'me',?,0,'shared','me','Md','owner')`,
      BASE_IDS.memberOwner, 'local-household', TS
    );
    ins(
      `INSERT INTO household_members VALUES (?,?, 'me',?,0,'shared','spouse','Aisha','partner')`,
      BASE_IDS.memberSecond, 'local-household', TS
    );
    ins(
      `INSERT INTO accounts VALUES ('acc-1','local-household','spouse',?,0,'shared','Bank','bank',NULL,1000,NULL,0)`,
      TS
    );
    ins(
      `INSERT INTO categories VALUES ('cat-1','local-household','me',?,0,'shared','Food',NULL,'expense','i','#000',0)`,
      TS
    );
    ins(
      `INSERT INTO transactions VALUES ('tx-1','local-household','spouse',?,0,'private','acc-1','cat-1','expense',200,'2026-12-02','Hers',NULL,NULL,NULL,0)`,
      TS
    );
    ins(
      `INSERT INTO transactions VALUES ('tx-2','local-household','me',?,0,'shared','acc-1','cat-1','expense',100,'2026-12-01','Mine',NULL,NULL,NULL,0)`,
      TS
    );

    // Mirror runMigrations: FK off around the rebuild transaction.
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN;');
    db.exec(MIGRATIONS[1].sql);
    db.exec('PRAGMA user_version = 2;');
    db.exec('COMMIT;');
    db.exec('PRAGMA foreign_keys = ON;');

    const version = db.prepare('PRAGMA user_version').get() as { user_version: number };
    assert.equal(version.user_version, 2);
    const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
    assert.equal(fkViolations.length, 0);

    const members = db
      .prepare('SELECT * FROM household_members ORDER BY display_name')
      .all() as Record<string, unknown>[];
    assert.equal(members.length, 2);
    const aisha = members.find((m) => m.display_name === 'Aisha')!;
    assert.equal(aisha.role, 'member');
    assert.equal(aisha.status, 'active');
    assert.equal(aisha.color, '#0F766E');
    assert.equal(aisha.auth_user_id, null);
    assert.equal(aisha.member_key, undefined);
    assert.equal(aisha.created_by, BASE_IDS.memberOwner);

    const txs = db.prepare('SELECT id, created_by FROM transactions ORDER BY id').all() as {
      id: string;
      created_by: string;
    }[];
    assert.deepEqual(txs.map((r) => ({ ...r })), [
      { id: 'tx-1', created_by: BASE_IDS.memberSecond },
      { id: 'tx-2', created_by: BASE_IDS.memberOwner },
    ]);
    const account = db.prepare('SELECT created_by FROM accounts').get() as { created_by: string };
    assert.equal(account.created_by, BASE_IDS.memberSecond);

    // New member with a UUID author now inserts cleanly (CHECKs gone),
    // while the retired 'partner' role is rejected.
    ins(
      `INSERT INTO household_members VALUES ('m-new','local-household',?, ?,0,'shared','Amma','viewer','active','#7C3AED',?,NULL)`,
      BASE_IDS.memberOwner, TS, TS
    );
    ins(
      `INSERT INTO transactions VALUES ('tx-3','local-household','m-new',?,0,'shared','acc-1','cat-1','expense',50,'2026-12-03','New',NULL,NULL,NULL,0)`,
      TS
    );
    assert.throws(() =>
      ins(
        `INSERT INTO household_members VALUES ('m-bad','local-household',?, ?,0,'shared','Bad','partner','active','#000',?,NULL)`,
        BASE_IDS.memberOwner, TS, TS
      )
    );
    db.close();
  });
});
