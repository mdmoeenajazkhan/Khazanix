import {
  DEFAULT_HOUSEHOLD_ID,
  DEFAULT_OWNER_MEMBER_ID,
  type BackupPayload,
  type DatabaseSnapshot,
  type DevicePreferences,
  type Household,
  type HouseholdMember,
  type MemberId,
  type MemberRole,
  type WorkspaceStatus,
  type WorkspaceType,
} from '../types/domain';
import { activeMembers } from './members';
import { CAPABILITY_REASONS, hasCapability } from './capabilities';

/**
 * Multiple workspaces (#35, ADR-003): Home, Parents, Flat, a small
 * company — separate ledgers in one app, switched explicitly, never mixed.
 *
 * Model (minimal, lossless): the `households` table IS the workspace
 * table and `household_id` on every domain row IS the workspace id, so
 * the pre-#35 single household becomes the first workspace (type
 * 'household') with zero row rewrites. A member row is a membership in
 * one workspace; `person_id` links the same person across workspaces
 * (own role in each). Placeholder members exist per workspace.
 *
 * Isolation rule: every screen/aggregate/export/notification reads a
 * snapshot scoped to the active workspace (scopeSnapshotToWorkspace),
 * and repositories refuse writes whose author/row/references belong to
 * another workspace or to an archived (read-only) workspace.
 */

export const WORKSPACE_TYPES: WorkspaceType[] = ['household', 'group', 'company'];

export const WORKSPACE_TYPE_LABELS: Record<WorkspaceType, string> = {
  household: 'Household',
  group: 'Group',
  company: 'Company',
};

/** Plain-language explanation shown when creating a workspace. */
export const WORKSPACE_TYPE_HINTS: Record<WorkspaceType, string> = {
  household: 'Home and family money, like the one you already have.',
  group: 'Flatmates, a trip, a club — shared costs with a set of people.',
  company: 'A small business or team tracking its own expenses.',
};

export const WORKSPACE_ICONS: Record<WorkspaceType, string> = {
  household: 'home-outline',
  group: 'people-outline',
  company: 'briefcase-outline',
};

export function isWorkspaceType(value: unknown): value is WorkspaceType {
  return value === 'household' || value === 'group' || value === 'company';
}

export function workspaceTypeLabel(type: WorkspaceType): string {
  return WORKSPACE_TYPE_LABELS[type] ?? 'Household';
}

/** Fill #35 fields on a possibly pre-#35 household row. Idempotent. */
export function normalizeWorkspaceRow(row: Household): Household {
  const raw = row as unknown as Record<string, unknown>;
  const type = isWorkspaceType(raw.workspace_type) ? raw.workspace_type : 'household';
  const status: WorkspaceStatus = raw.status === 'archived' ? 'archived' : 'active';
  return {
    ...row,
    // The workspace row's household_id is its own id (ADR-003).
    household_id: row.id,
    workspace_type: type,
    icon:
      typeof raw.icon === 'string' && raw.icon ? raw.icon : WORKSPACE_ICONS[type],
    status,
    archived_at:
      status === 'archived' && typeof raw.archived_at === 'string'
        ? raw.archived_at
        : null,
  };
}

const SNAPSHOT_TABLES = [
  'households',
  'household_members',
  'accounts',
  'categories',
  'transactions',
  'recurring_renewals',
  'attachments',
  'category_budgets',
  'recurring_templates',
  'savings_goals',
  'goal_contributions',
  'wealth_items',
  'net_worth_snapshots',
  'audit_log',
] as const;

/**
 * Lossless single-household -> workspace migration for a snapshot (web
 * storage, backup import): every row is kept, workspace fields get
 * defaults, members get person_id. If data references a workspace with
 * no household row (damaged/partial backup), a placeholder workspace row
 * is synthesised so the records stay visible instead of vanishing.
 */
export function normalizeSnapshotWorkspaces(input: DatabaseSnapshot): {
  snapshot: DatabaseSnapshot;
  changed: boolean;
} {
  let changed = false;
  const households = (input.households ?? []).map((h) => {
    const next = normalizeWorkspaceRow(h);
    if (JSON.stringify(next) !== JSON.stringify(h)) changed = true;
    return next;
  });
  const known = new Set(households.map((h) => h.id));
  const referenced = new Set<string>();
  for (const table of SNAPSHOT_TABLES) {
    if (table === 'households') continue;
    for (const row of (input[table] ?? []) as { household_id?: string }[]) {
      if (row.household_id) referenced.add(row.household_id);
    }
  }
  for (const id of referenced) {
    if (!known.has(id)) {
      households.push({
        id,
        household_id: id,
        created_by: DEFAULT_OWNER_MEMBER_ID,
        updated_at: new Date(0).toISOString(),
        is_deleted: 0,
        visibility: 'shared',
        name: id === DEFAULT_HOUSEHOLD_ID ? 'Our Family Finance' : 'Recovered workspace',
        currency_code: 'INR',
        currency_symbol: '₹',
        workspace_type: 'household',
        icon: WORKSPACE_ICONS.household,
        status: 'active',
        archived_at: null,
      });
      changed = true;
    }
  }
  const household_members = (input.household_members ?? []).map((m) => {
    if (m.person_id) return m;
    changed = true;
    return { ...m, person_id: m.id };
  });
  const audit_log = Array.isArray(input.audit_log) ? input.audit_log : [];
  if (audit_log !== input.audit_log) changed = true;
  return {
    snapshot: { ...input, households, household_members, audit_log },
    changed,
  };
}

/** Workspaces that exist (not soft-deleted), oldest first for stability. */
export function visibleWorkspaces(households: Household[]): Household[] {
  return households
    .filter((h) => h.is_deleted === 0)
    .map(normalizeWorkspaceRow)
    .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
}

export function activeWorkspaces(households: Household[]): Household[] {
  return visibleWorkspaces(households).filter((h) => h.status === 'active');
}

export function isArchivedWorkspace(workspace: Household | null | undefined): boolean {
  return !!workspace && normalizeWorkspaceRow(workspace).status === 'archived';
}

/**
 * The switcher is invisible for single-workspace users (#35): household
 * copy and flow stay exactly as before until a second workspace exists
 * (archived ones still count, so they stay reachable to restore).
 */
export function shouldShowWorkspaceSwitcher(households: Household[]): boolean {
  return visibleWorkspaces(households).length > 1;
}

/**
 * Which workspace is active: the persisted choice if it still exists
 * (archived may be viewed read-only), else the first active workspace,
 * else the first workspace, else the default household id.
 */
export function resolveActiveWorkspaceId(
  households: Household[],
  preferredId: string | null | undefined
): string {
  const visible = visibleWorkspaces(households);
  if (preferredId && visible.some((h) => h.id === preferredId)) return preferredId;
  return (
    visible.find((h) => h.status === 'active')?.id ??
    visible[0]?.id ??
    DEFAULT_HOUSEHOLD_ID
  );
}

/**
 * The isolation boundary: a snapshot containing ONLY one workspace's
 * rows. Every list, total, search, budget, goal, net-worth, renewal,
 * vault, CSV export and reminder plan is computed from this, so nothing
 * from another workspace can leak into an aggregate.
 */
export function scopeSnapshotToWorkspace(
  snapshot: DatabaseSnapshot,
  workspaceId: string
): DatabaseSnapshot {
  const scoped = {} as Record<string, unknown[]>;
  for (const table of SNAPSHOT_TABLES) {
    const rows = (snapshot[table] ?? []) as { household_id: string }[];
    scoped[table] = rows.filter((r) => r.household_id === workspaceId);
  }
  return scoped as unknown as DatabaseSnapshot;
}

/**
 * Owner/admin of a workspace may create/rename/archive/restore (#35).
 * Delegates to the #36 capability matrix (manage_workspace).
 */
export function canManageWorkspace(role: MemberRole | undefined): boolean {
  return hasCapability(role, 'manage_workspace');
}

export const WORKSPACE_NAME_MAX_LENGTH = 60;

export function createWorkspaceError(input: {
  name: string;
  type: WorkspaceType;
  actorRole: MemberRole | undefined;
  actorWorkspaceArchived: boolean;
}): string | null {
  if (!canManageWorkspace(input.actorRole)) {
    return CAPABILITY_REASONS.manage_workspace;
  }
  if (input.actorWorkspaceArchived) {
    return 'This workspace is archived (read-only). Switch to an active workspace first.';
  }
  if (!input.name.trim()) return 'Give the workspace a name, like Parents or Flat.';
  if (input.name.trim().length > WORKSPACE_NAME_MAX_LENGTH) {
    return `Keep the name under ${WORKSPACE_NAME_MAX_LENGTH} characters.`;
  }
  if (!isWorkspaceType(input.type)) return 'Choose Household, Group or Company.';
  return null;
}

export function renameWorkspaceError(input: {
  name: string;
  actorRole: MemberRole | undefined;
  archived: boolean;
}): string | null {
  if (!canManageWorkspace(input.actorRole)) {
    return CAPABILITY_REASONS.manage_workspace;
  }
  if (input.archived) {
    return 'This workspace is archived (read-only). Restore it to make changes.';
  }
  if (!input.name.trim()) return 'Give the workspace a name.';
  if (input.name.trim().length > WORKSPACE_NAME_MAX_LENGTH) {
    return `Keep the name under ${WORKSPACE_NAME_MAX_LENGTH} characters.`;
  }
  return null;
}

/**
 * Archive = read-only + restorable, never hard-delete. The last active
 * workspace cannot be archived, so the app always opens somewhere usable.
 */
export function archiveWorkspaceError(input: {
  households: Household[];
  workspaceId: string;
  actorRole: MemberRole | undefined;
}): string | null {
  if (!hasCapability(input.actorRole, 'archive_workspace')) {
    return CAPABILITY_REASONS.archive_workspace;
  }
  const target = visibleWorkspaces(input.households).find((h) => h.id === input.workspaceId);
  if (!target) return 'Workspace not found.';
  if (target.status === 'archived') return 'This workspace is already archived.';
  if (activeWorkspaces(input.households).length <= 1) {
    return 'This is your only active workspace, so it cannot be archived.';
  }
  return null;
}

export function restoreWorkspaceError(input: {
  households: Household[];
  workspaceId: string;
  actorRole: MemberRole | undefined;
}): string | null {
  if (!hasCapability(input.actorRole, 'archive_workspace')) {
    return CAPABILITY_REASONS.archive_workspace;
  }
  const target = visibleWorkspaces(input.households).find((h) => h.id === input.workspaceId);
  if (!target) return 'Workspace not found.';
  if (target.status !== 'archived') return 'This workspace is not archived.';
  return null;
}

/** Write guard for an archived workspace (read-only everywhere). */
export function archivedWorkspaceWriteError(
  workspace: Household | null | undefined
): string | null {
  return isArchivedWorkspace(workspace)
    ? `"${workspace?.name}" is archived and read-only. Restore it in Settings to make changes.`
    : null;
}

/**
 * Deterministic per-workspace variant of a stable seed id. The default
 * workspace keeps the legacy ids (existing installs/purge unchanged);
 * other workspaces get distinct ids so sample/template rows can exist
 * once per workspace without primary-key collisions.
 */
export function deriveWorkspaceScopedId(workspaceId: string, baseId: string): string {
  if (workspaceId === DEFAULT_HOUSEHOLD_ID) return baseId;
  const seed = `${workspaceId}:${baseId}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i += 1) {
    h1 = Math.imul(h1 ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ seed.charCodeAt(seed.length - 1 - i), 0x811c9dc5) >>> 0;
  }
  const hex = (n: number) => n.toString(16).padStart(8, '0');
  const raw = `${hex(h1)}${hex(h2)}${hex(h1 ^ h2)}${hex(Math.imul(h1, 31) ^ h2)}`;
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-4${raw.slice(13, 16)}-8${raw.slice(17, 20)}-${raw.slice(20, 32)}`;
}

/**
 * Device prefs after switching workspace: remember who was active in the
 * workspace we leave, restore who was active in the one we enter (owner
 * fallback), and clear the last-used account so a stale account id from
 * another workspace is never preselected. Combined/member scope reset
 * is handled by the caller (scope is not persisted).
 */
export function prefsAfterWorkspaceSwitch(
  prefs: DevicePreferences,
  workspaceId: string,
  members: HouseholdMember[]
): DevicePreferences {
  const remembered = {
    ...(prefs.active_member_by_workspace ?? {}),
    [prefs.active_workspace_id]: prefs.active_member_id,
  };
  const inWorkspace = activeMembers(members).filter(
    (m) => m.household_id === workspaceId
  );
  const wanted = remembered[workspaceId];
  const nextMember =
    inWorkspace.find((m) => m.id === wanted) ??
    inWorkspace.find((m) => m.role === 'owner') ??
    inWorkspace[0];
  return {
    ...prefs,
    active_workspace_id: workspaceId,
    active_member_id: nextMember?.id ?? prefs.active_member_id,
    active_member_by_workspace: remembered,
    last_used_account_id: null,
  };
}

/** Keep the per-workspace remembered member in step with manual switches. */
export function prefsAfterActiveMemberChange(
  prefs: DevicePreferences,
  memberId: MemberId
): DevicePreferences {
  return {
    ...prefs,
    active_member_id: memberId,
    active_member_by_workspace: {
      ...(prefs.active_member_by_workspace ?? {}),
      [prefs.active_workspace_id]: memberId,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Backup scope (#35): export all workspaces or just one; a            */
/* single-workspace backup imports into the chosen (active) workspace. */
/* ------------------------------------------------------------------ */

export function filterSnapshotForBackup(
  snapshot: DatabaseSnapshot,
  scope: 'all' | 'workspace',
  workspaceId: string
): DatabaseSnapshot {
  return scope === 'all' ? snapshot : scopeSnapshotToWorkspace(snapshot, workspaceId);
}

const REFERENCE_FIELDS = [
  'created_by',
  'member_id',
  'account_id',
  'category_id',
  'parent_id',
  'renewal_id',
  'goal_id',
  'transaction_id',
  'linked_entity_id',
  // #36: approver pointer + audit target follow the member id remap.
  'submits_to_member_id',
  'target_id',
] as const;

/**
 * Prepares backup tables for import.
 *
 * - Multi-workspace ('all') backups merge as-is: workspaces restore with
 *   their own ids, members and roles.
 * - A single-workspace backup (including every v1–v7 backup) imports
 *   into the CHOSEN workspace. If it came from that same workspace it
 *   merges as-is (newer records win). If it came from elsewhere, every
 *   row is retargeted: household_id becomes the chosen workspace and row
 *   ids are deterministically re-derived (so stable seed/member ids from
 *   another workspace/device can never collide or overwrite), references
 *   follow, and an imported owner is demoted to admin when the chosen
 *   workspace already has an owner (exactly-one-owner preserved, no data
 *   lost). The chosen workspace keeps its own name/type/currency.
 */
export function prepareBackupImportTables(input: {
  payload: BackupPayload;
  local: DatabaseSnapshot;
  targetWorkspaceId: string;
}): { tables: DatabaseSnapshot; remapped: boolean; sourceWorkspaceIds: string[] } {
  const { payload, local, targetWorkspaceId } = input;
  const tables = normalizeSnapshotWorkspaces(payload.tables).snapshot;
  const sourceWorkspaceIds = [
    ...new Set(tables.households.filter((h) => h.is_deleted === 0).map((h) => h.id)),
  ];
  // An explicit all-workspaces export restores workspaces as they were;
  // legacy (v1-v7, no scope) and single-workspace exports retarget below.
  if (payload.scope === 'all' || sourceWorkspaceIds.length > 1) {
    return { tables, remapped: false, sourceWorkspaceIds };
  }
  const sourceId = sourceWorkspaceIds[0] ?? payload.household_id ?? DEFAULT_HOUSEHOLD_ID;
  if (sourceId === targetWorkspaceId) {
    return { tables, remapped: false, sourceWorkspaceIds };
  }

  const idMap = new Map<string, string>();
  for (const table of SNAPSHOT_TABLES) {
    if (table === 'households') continue;
    for (const row of tables[table] as { id: string }[]) {
      idMap.set(row.id, deriveWorkspaceScopedId(targetWorkspaceId, `import:${sourceId}:${row.id}`));
    }
  }
  const targetHasOwner = activeMembers(local.household_members).some(
    (m) => m.household_id === targetWorkspaceId && m.role === 'owner'
  );
  let importedOwnerKept = false;

  const remapped = {} as Record<string, unknown[]>;
  for (const table of SNAPSHOT_TABLES) {
    if (table === 'households') {
      // Chosen workspace keeps its identity; only synthesise its row if
      // it somehow does not exist locally yet.
      const existsLocally = local.households.some((h) => h.id === targetWorkspaceId);
      remapped[table] = existsLocally
        ? []
        : tables.households.map((h) => ({
            ...h,
            id: targetWorkspaceId,
            household_id: targetWorkspaceId,
          }));
      continue;
    }
    remapped[table] = (tables[table] as unknown as Record<string, unknown>[]).map((row) => {
      const next: Record<string, unknown> = {
        ...row,
        id: idMap.get(row.id as string) ?? row.id,
        household_id: targetWorkspaceId,
      };
      for (const field of REFERENCE_FIELDS) {
        const value = next[field];
        if (typeof value === 'string' && idMap.has(value)) {
          next[field] = idMap.get(value);
        }
      }
      if (Array.isArray(next.split_lines)) {
        next.split_lines = (next.split_lines as Record<string, unknown>[]).map((line) => ({
          ...line,
          category_id:
            typeof line.category_id === 'string' && idMap.has(line.category_id)
              ? idMap.get(line.category_id)
              : line.category_id,
        }));
      }
      if (table === 'household_members' && next.role === 'owner' && next.is_deleted === 0 && next.status === 'active') {
        if (targetHasOwner || importedOwnerKept) {
          next.role = 'admin';
          next.is_placeholder = next.is_placeholder === 1 ? 1 : 0;
        } else {
          importedOwnerKept = true;
          next.is_placeholder = 0;
        }
      }
      if (table === 'household_members' && next.role === 'owner' && next.status !== 'active') {
        // #40: only an active member can be owner; lifecycle history kept.
        next.role = 'admin';
      }
      return next;
    });
  }
  return {
    tables: remapped as unknown as DatabaseSnapshot,
    remapped: true,
    sourceWorkspaceIds,
  };
}
