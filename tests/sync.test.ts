import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { BASE_IDS, buildBaseCatalog, buildSampleData } from '../src/db/seedData';
import type { Transaction } from '../src/types/domain';
import {
  buildBackupPayload,
  computeDeltaRecords,
  escapeCsvCell,
  mergeRecordsLww,
  resolveLastWriteWins,
  serializeTransactionsToCsv,
  validateBackupPayload,
} from '../src/utils/sync';

describe('sync and backup utilities', () => {
  const baseTx: Transaction = {
    id: '11111111-1111-4111-8111-111111111111',
    household_id: 'local-household',
    created_by: BASE_IDS.memberOwner,
    updated_at: '2026-12-28T10:00:00.000Z',
    is_deleted: 0,
    visibility: 'shared',
    account_id: 'acc-1',
    category_id: 'cat-1',
    type: 'expense',
    amount: 500,
    occurred_at: '2026-12-28',
    title: 'Coffee',
    notes: null,
    trip_tag: null,
    renewal_id: null,
    is_sample: 0,
  };

  it('resolves Last-Write-Wins by updated_at and favors tombstones on ties', () => {
    const older = { ...baseTx, amount: 500, updated_at: '2026-12-28T10:00:00.000Z' };
    const newer = { ...baseTx, amount: 650, updated_at: '2026-12-28T10:05:00.000Z' };
    assert.equal(resolveLastWriteWins(older, newer).amount, 650);
    assert.equal(resolveLastWriteWins(newer, older).amount, 650);

    const activeTie: Transaction = { ...baseTx, is_deleted: 0, updated_at: '2026-12-28T10:05:00.000Z' };
    const deletedTie: Transaction = { ...baseTx, is_deleted: 1, updated_at: '2026-12-28T10:05:00.000Z' };
    assert.equal(resolveLastWriteWins(activeTie, deletedTie).is_deleted, 1);
    assert.equal(resolveLastWriteWins(deletedTie, activeTie).is_deleted, 1);
  });

  it('computes delta records strictly after lastSyncedAt including tombstones', () => {
    const records = [
      { ...baseTx, id: 'a', updated_at: '2026-12-28T09:00:00.000Z' },
      { ...baseTx, id: 'b', updated_at: '2026-12-28T10:00:00.000Z' },
      { ...baseTx, id: 'c', updated_at: '2026-12-28T11:00:00.000Z', is_deleted: 1 as const },
    ];
    const delta = computeDeltaRecords(records, '2026-12-28T10:00:00.000Z');
    assert.deepEqual(
      delta.map((r) => r.id),
      ['c']
    );
  });

  it('merges incoming batches without creating duplicate UUID rows', () => {
    const local = [baseTx];
    const incoming = [
      { ...baseTx, title: 'Updated Coffee', updated_at: '2026-12-28T12:00:00.000Z' },
      { ...baseTx, id: '22222222-2222-4222-8222-222222222222', title: 'Tea' },
    ];
    const merged = mergeRecordsLww(local, incoming);
    assert.equal(merged.length, 2);
    assert.equal(merged.find((r) => r.id === baseTx.id)?.title, 'Updated Coffee');
  });

  it('escapes CSV values and omits soft-deleted transactions', () => {
    assert.equal(escapeCsvCell('Hello, "World"'), '"Hello, ""World"""');
    const base = buildBaseCatalog('2026-12-28T00:00:00.000Z');
    const sample = buildSampleData(new Date('2026-12-28T00:00:00'));
    const withOneDeleted = sample.transactions.map((t, idx) =>
      idx === 0 ? { ...t, is_deleted: 1 as const } : t
    );

    const csv = serializeTransactionsToCsv(withOneDeleted, base.accounts, base.categories);
    const lines = csv.split('\n');
    // Header + active rows
    assert.equal(lines.length, sample.transactions.length);
  });

  it('builds and validates backup payloads containing full sync metadata', () => {
    const base = buildBaseCatalog('2026-12-28T00:00:00.000Z');
    const sample = buildSampleData(new Date('2026-12-28T00:00:00'));
    const payload = buildBackupPayload({ ...base, ...sample });
    const validated = validateBackupPayload(JSON.parse(JSON.stringify(payload)));
    assert.equal(validated.schema_version, 10);
    assert.equal(validated.tables.transactions.length, sample.transactions.length);

    assert.throws(() => validateBackupPayload({ schema_version: 1, tables: {} }));
    assert.throws(() =>
      validateBackupPayload({
        ...payload,
        tables: {
          ...payload.tables,
          transactions: [{ id: 'broken-row' }],
        },
      })
    );
  });
});
