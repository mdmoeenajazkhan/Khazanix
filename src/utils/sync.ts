import {
  DEFAULT_HOUSEHOLD_ID,
  DEFAULT_OWNER_MEMBER_ID,
  type Account,
  type BackupPayload,
  type Category,
  type DatabaseSnapshot,
  type HouseholdMember,
  type MemberId,
  type SyncMetadata,
  type Transaction,
  type Visibility,
} from '../types/domain';
import { getCategoryDisplayName } from './finance';
import { migrateLegacySnapshot } from './members';
import {
  filterSnapshotForBackup,
  normalizeSnapshotWorkspaces,
} from './workspaces';

/** v9 = #36 capabilities/audit/approver. v1–v8 backups still import (empty audit log, no approver). */
export const BACKUP_SCHEMA_VERSION = 10;

export function nowIsoUtc(): string {
  return new Date().toISOString();
}

export function createSyncMetadata(params: {
  id: string;
  household_id?: string;
  created_by?: MemberId;
  visibility?: Visibility;
  updated_at?: string;
  is_deleted?: 0 | 1;
}): SyncMetadata {
  return {
    id: params.id,
    household_id: params.household_id ?? DEFAULT_HOUSEHOLD_ID,
    created_by: params.created_by ?? DEFAULT_OWNER_MEMBER_ID,
    updated_at: params.updated_at ?? nowIsoUtc(),
    is_deleted: params.is_deleted ?? 0,
    visibility: params.visibility ?? 'shared',
  };
}

/**
 * Last-Write-Wins (LWW) conflict resolver for delta sync and backup imports.
 * Prefers the record with the newer ISO UTC `updated_at`. On identical timestamps,
 * prefers soft-delete (`is_deleted = 1`) so deletes are not accidentally resurrected.
 */
export function resolveLastWriteWins<T extends SyncMetadata>(local: T, remote: T): T {
  const localTime = Date.parse(local.updated_at);
  const remoteTime = Date.parse(remote.updated_at);

  if (Number.isNaN(localTime) && !Number.isNaN(remoteTime)) return remote;
  if (!Number.isNaN(localTime) && Number.isNaN(remoteTime)) return local;

  if (remoteTime > localTime) return remote;
  if (localTime > remoteTime) return local;

  if (remote.is_deleted !== local.is_deleted) {
    return remote.is_deleted === 1 ? remote : local;
  }
  return local;
}

/**
 * Returns records modified strictly after `lastSyncedAt` (including soft deletes),
 * suitable for delta sync pushes to Supabase.
 */
export function computeDeltaRecords<T extends SyncMetadata>(
  records: T[],
  lastSyncedAt: string | null
): T[] {
  if (!lastSyncedAt) {
    return [...records];
  }
  const cursor = Date.parse(lastSyncedAt);
  if (Number.isNaN(cursor)) {
    return [...records];
  }
  return records.filter((record) => {
    const updated = Date.parse(record.updated_at);
    return !Number.isNaN(updated) && updated > cursor;
  });
}

/**
 * Merges an incoming batch of records into local records using LWW by UUID `id`.
 */
export function mergeRecordsLww<T extends SyncMetadata>(localRecords: T[], incomingRecords: T[]): T[] {
  const map = new Map<string, T>();
  for (const record of localRecords) {
    map.set(record.id, record);
  }
  for (const incoming of incomingRecords) {
    const existing = map.get(incoming.id);
    map.set(incoming.id, existing ? resolveLastWriteWins(existing, incoming) : incoming);
  }
  return Array.from(map.values());
}

/**
 * RFC 4180 CSV field escaping.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

/**
 * Serializes active transactions into a clean CSV export string.
 */
export function serializeTransactionsToCsv(
  transactions: Transaction[],
  accounts: Account[],
  categories: Category[],
  members: HouseholdMember[] = []
): string {
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const memberMap = new Map(members.map((m) => [m.id, m.display_name]));

  const headers = [
    'id',
    'date',
    'title',
    'type',
    'amount',
    'category',
    'account',
    'trip_tag',
    'member',
    'visibility',
    'notes',
    'tags',
    'split_category',
    'split_amount',
    'updated_at',
  ];

  // #20: a split entry exports one row per line; `amount` stays the parent
  // total on the first line only (0 on later lines) so summing `amount`
  // never double-counts, and split_amount carries each line.
  const rows = transactions
    .filter((tx) => tx.is_deleted === 0)
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
    .flatMap((tx) => {
      const lines = (tx.split_lines?.length ?? 0) >= 2 ? tx.split_lines! : [null];
      return lines.map((line, i) => ({ tx, line, i }));
    })
    .map(({ tx, line, i }) => [
      tx.id,
      tx.occurred_at,
      tx.title,
      tx.type,
      (line && i > 0 ? 0 : tx.amount).toFixed(2),
      getCategoryDisplayName(tx.category_id, categoryMap),
      accountMap.get(tx.account_id)?.name ?? 'Unknown',
      tx.trip_tag ?? '',
      memberMap.get(tx.created_by) ?? tx.created_by,
      tx.visibility,
      tx.notes ?? '',
      (tx.tags ?? []).join(' '),
      line ? getCategoryDisplayName(line.category_id, categoryMap) : '',
      line ? line.amount.toFixed(2) : '',
      tx.updated_at,
    ]);

  return [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\n');
}

/**
 * Backup export (#35 decision): default is ALL workspaces (a full-device
 * restore copy); scope 'workspace' exports only the chosen workspace.
 * A single-workspace backup imports into the workspace chosen at import
 * time (the active workspace); an 'all' backup restores every workspace.
 */
export function buildBackupPayload(
  tables: DatabaseSnapshot,
  appVersion = '0.1.0',
  householdId = DEFAULT_HOUSEHOLD_ID,
  scope: 'all' | 'workspace' = 'all'
): BackupPayload {
  return {
    schema_version: BACKUP_SCHEMA_VERSION,
    app_version: appVersion,
    exported_at: nowIsoUtc(),
    household_id: householdId,
    scope,
    tables: filterSnapshotForBackup(tables, scope, householdId),
  };
}

const REQUIRED_TABLE_KEYS: (keyof DatabaseSnapshot)[] = [
  'households',
  'household_members',
  'accounts',
  'categories',
  'transactions',
  'recurring_renewals',
  'attachments',
];
// Added in backup v4 (#18); older backups omit it and import with none.
const OPTIONAL_TABLE_KEYS: (keyof DatabaseSnapshot)[] = [
  'category_budgets', 'recurring_templates',
  'savings_goals', 'goal_contributions', 'wealth_items', 'net_worth_snapshots',
  // Added in backup v9 (#36); older backups import with an empty log.
  'audit_log',
];

function isRecordWithSyncMeta(item: unknown): item is SyncMetadata {
  if (!item || typeof item !== 'object') return false;
  const r = item as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    typeof r.household_id === 'string' &&
    typeof r.created_by === 'string' && r.created_by.length > 0 &&
    typeof r.updated_at === 'string' &&
    (r.is_deleted === 0 || r.is_deleted === 1) &&
    (r.visibility === 'shared' || r.visibility === 'private')
  );
}

/**
 * Strictly validates a parsed JSON backup before importing. Accepts
 * schema v1 (legacy me/spouse, migrated on the way in), v2 (M1), v3 (#19),
 * v4 (#18 budgets), v5 (#20), v6 (#22), v7 (#34 member profiles),
 * v8 (#35 workspaces; v1–v7 import into one chosen workspace) and
 * v9 (#36 audit log + approver pointer; v1–v8 get empty/null defaults).
 */
export function validateBackupPayload(input: unknown): BackupPayload {
  if (!input || typeof input !== 'object') {
    throw new Error('Invalid backup file: expected a JSON object.');
  }
  const obj = input as Record<string, unknown>;
  if (typeof obj.schema_version !== 'number') {
    throw new Error('Invalid backup file: missing numeric schema_version.');
  }
  if (obj.schema_version < 1 || obj.schema_version > BACKUP_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported backup schema_version ${obj.schema_version}; this app reads up to v${BACKUP_SCHEMA_VERSION}.`
    );
  }
  if (!obj.tables || typeof obj.tables !== 'object') {
    throw new Error('Invalid backup file: missing tables object.');
  }

  const tables = obj.tables as Record<string, unknown>;
  for (const key of REQUIRED_TABLE_KEYS) {
    const arr = tables[key];
    if (!Array.isArray(arr)) {
      throw new Error(`Invalid backup file: missing array for table "${key}".`);
    }
    for (const row of arr) {
      if (!isRecordWithSyncMeta(row)) {
        throw new Error(`Invalid backup file: row in "${key}" is missing required sync metadata.`);
      }
    }
  }
  for (const key of OPTIONAL_TABLE_KEYS) {
    const arr = tables[key];
    if (arr === undefined) {
      tables[key] = [];
      continue;
    }
    if (!Array.isArray(arr)) {
      throw new Error(`Invalid backup file: table "${key}" must be an array.`);
    }
    for (const row of arr) {
      if (!isRecordWithSyncMeta(row)) {
        throw new Error(`Invalid backup file: row in "${key}" is missing required sync metadata.`);
      }
    }
  }

  // M1: v1 backups carry created_by 'me'/'spouse' and partner roles;
  // migrate to member UUIDs before anything merges them.
  const payload = obj as unknown as BackupPayload;
  const { snapshot } = migrateLegacySnapshot(payload.tables);
  const normalized = normalizeSnapshotWorkspaces(snapshot).snapshot;
  return {
    ...payload,
    schema_version: BACKUP_SCHEMA_VERSION,
    scope: payload.scope === 'workspace' || payload.scope === 'all' ? payload.scope : undefined,
    tables: normalized,
  };
}
