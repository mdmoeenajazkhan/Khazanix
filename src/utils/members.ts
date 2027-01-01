import {
  DEFAULT_HOUSEHOLD_ID,
  DEFAULT_OWNER_MEMBER_ID,
  DEFAULT_SECOND_MEMBER_ID,
  type DatabaseSnapshot,
  type DevicePreferences,
  type HouseholdMember,
  type MemberId,
  type MemberRole,
} from '../types/domain';
import { approverError, hasCapability } from './capabilities';

/**
 * M1 N-member local model: pure member/role rules + legacy migration.
 *
 * Decisions (Md, 2026-12-30): D-2 roles owner/admin/member/viewer with
 * exactly one owner; D-4 the former fixed 'spouse' is a normal member;
 * D-7 Combined scope hides everyone's private entries.
 *
 * Local roles are gating on a shared device, NOT security — anyone who can
 * unlock the app can switch the active member. Real enforcement arrives
 * with accounts + RLS (M2/M3, docs/INVITES_PLAN.md).
 */

/** Avatar palette; every colour carries white initials at AA contrast. */
export const MEMBER_COLORS = [
  '#96600F', // gold (owner default)
  '#0F766E', // teal
  '#7C3AED', // violet
  '#B42318', // red
  '#1D4ED8', // blue
  '#A16207', // ochre
  '#BE185D', // pink
  '#166534', // green
] as const;

export const MEMBER_ROLES: MemberRole[] = ['owner', 'admin', 'member', 'viewer'];
/** Roles that may be assigned when adding/editing (never a second owner). */
export const ASSIGNABLE_ROLES: Exclude<MemberRole, 'owner'>[] = ['admin', 'member', 'viewer'];

export const MEMBER_LABEL_MAX_LENGTH = 60;

/** Placeholder = in the ledger, no login/device of their own yet (#34). */
export function isPlaceholderMember(member: HouseholdMember): boolean {
  return member.is_placeholder === 1 && !member.auth_user_id;
}

/** Plain household wording for a member's status (#34). */
export function memberStatusText(member: HouseholdMember): string {
  if (member.status === 'inactive') return 'Inactive';
  if (member.status === 'left') return 'Left';
  if (member.status === 'removed' || member.is_deleted === 1) return 'Removed';
  return isPlaceholderMember(member) ? 'No login yet' : 'Uses this device';
}

/** Honest retention copy (#40): removal/leave never deletes history, and
 *  a copy already on someone's own device cannot be wiped from here. */
export const MEMBER_RETENTION_COPY =
  'Entries they added stay in this workspace, still showing their name. ' +
  'Their private entries stay hidden from everyone else. This does not ' +
  'delete any records, and it cannot erase a copy already on their own device.';

/**
 * One-line profile summary: role, optional label, status, joined date.
 * The label is shown here and nowhere in logic (display-only, #34).
 */
export function memberProfileSummary(member: HouseholdMember): string {
  const joined = member.joined_at ? member.joined_at.slice(0, 10) : '';
  return [
    roleLabel(member.role),
    member.member_label?.trim() ? member.member_label.trim() : null,
    memberStatusText(member),
    joined ? `Joined ${joined}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function roleLabel(role: MemberRole): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'admin':
      return 'Admin';
    case 'member':
      return 'Member';
    case 'viewer':
      return 'Viewer';
  }
}

/**
 * Viewers are read-only; owner/admin/member may add and edit entries.
 * Delegates to the #36 capability matrix (src/utils/capabilities.ts),
 * the single source of truth both repositories enforce.
 */
export function canWrite(role: MemberRole | undefined): boolean {
  return hasCapability(role, 'add_entry');
}

/** Only owner/admin manage members (add, rename, role, remove). */
export function canManageMembers(role: MemberRole | undefined): boolean {
  return hasCapability(role, 'manage_members');
}

/** Deterministic palette colour for a member id (stable across devices). */
export function memberColorForId(id: MemberId): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return MEMBER_COLORS[hash % MEMBER_COLORS.length];
}

/** Next palette colour not already used by an active member, if any. */
export function nextMemberColor(members: HouseholdMember[]): string {
  const used = new Set(members.filter((m) => m.is_deleted === 0).map((m) => m.color));
  return MEMBER_COLORS.find((c) => !used.has(c)) ?? memberColorForId(String(members.length));
}

export function activeMembers(members: HouseholdMember[]): HouseholdMember[] {
  return members.filter((m) => m.is_deleted === 0 && m.status === 'active');
}

/**
 * Members who may be picked for new entries, scopes and approvers (#40):
 * active only. Inactive/left/removed members keep their history and
 * attribution but are excluded from every picker and the scope toggle.
 */
export function pickerMembers(members: HouseholdMember[]): HouseholdMember[] {
  return activeMembers(members);
}

/** Every membership incl. inactive/left/removed, for Settings (#40). */
export function allMembers(members: HouseholdMember[]): HouseholdMember[] {
  const rank = { active: 0, inactive: 1, left: 2, removed: 3 } as const;
  return [...members].sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      (a.role === 'owner' ? 0 : 1) - (b.role === 'owner' ? 0 : 1) ||
      a.joined_at.localeCompare(b.joined_at) ||
      a.display_name.localeCompare(b.display_name)
  );
}

export function findOwner(members: HouseholdMember[]): HouseholdMember | undefined {
  return activeMembers(members).find((m) => m.role === 'owner');
}

/**
 * Exactly-one-owner invariant over active members OF ONE WORKSPACE (#35:
 * each workspace has its own owner; the same person may own several).
 * With no workspaceId, every workspace present is checked. Returns an
 * error string or null. Checked after member mutations and backup merges.
 */
export function ownerInvariantError(
  members: HouseholdMember[],
  workspaceId?: string
): string | null {
  const active = activeMembers(members);
  const workspaceIds = workspaceId
    ? [workspaceId]
    : [...new Set(active.map((m) => m.household_id))];
  for (const id of workspaceIds) {
    const owners = active.filter((m) => m.household_id === id && m.role === 'owner');
    if (owners.length === 0) return 'Each workspace must have an active owner. Transfer ownership first.';
    if (owners.length > 1) return 'A workspace can have only one owner.';
  }
  return null;
}

/** Members of one workspace only — member rules never see other workspaces. */
export function membersOfWorkspace(
  members: HouseholdMember[],
  workspaceId: string
): HouseholdMember[] {
  return members.filter((m) => m.household_id === workspaceId);
}

export function addMemberError(
  members: HouseholdMember[],
  actorId: MemberId,
  name: string,
  role: MemberRole,
  memberLabel = '',
  submitsToMemberId: MemberId | null = null,
  newMemberId: MemberId = ''
): string | null {
  const actor = activeMembers(members).find((m) => m.id === actorId);
  if (!actor || !canManageMembers(actor.role)) {
    return 'Only the owner or an admin can add members.';
  }
  members = membersOfWorkspace(members, actor.household_id);
  if (!name.trim()) return 'Enter a name for the new member.';
  if (memberLabel.trim().length > MEMBER_LABEL_MAX_LENGTH) {
    return `Keep the label under ${MEMBER_LABEL_MAX_LENGTH} characters.`;
  }
  if (role === 'owner') return 'The household already has an owner.';
  return approverError(members, newMemberId, submitsToMemberId, actor.household_id);
}

export function updateMemberError(
  members: HouseholdMember[],
  actorId: MemberId,
  memberId: MemberId,
  patch: { display_name?: string; role?: MemberRole; member_label?: string; is_placeholder?: 0 | 1; submits_to_member_id?: MemberId | null }
): string | null {
  const actor = activeMembers(members).find((m) => m.id === actorId);
  if (!actor || !canManageMembers(actor.role)) {
    return 'Only the owner or an admin can change members.';
  }
  const target = activeMembers(members).find(
    (m) => m.id === memberId && m.household_id === actor.household_id
  );
  if (!target) return 'Member not found.';
  if (patch.display_name !== undefined && !patch.display_name.trim()) {
    return 'Enter a name.';
  }
  if (
    patch.member_label !== undefined &&
    patch.member_label.trim().length > MEMBER_LABEL_MAX_LENGTH
  ) {
    return `Keep the label under ${MEMBER_LABEL_MAX_LENGTH} characters.`;
  }
  if (target.role === 'owner' && patch.is_placeholder === 1) {
    return 'The owner uses this device and cannot be a placeholder member.';
  }
  if (patch.role !== undefined) {
    if (target.role === 'owner' && patch.role !== 'owner') {
      return "The owner's role cannot be changed.";
    }
    if (target.role !== 'owner' && patch.role === 'owner') {
      return 'The household already has an owner.';
    }
  }
  if (patch.submits_to_member_id !== undefined) {
    const approver = approverError(
      members, memberId, patch.submits_to_member_id, actor.household_id
    );
    if (approver) return approver;
  }
  return null;
}

export function removeMemberError(
  members: HouseholdMember[],
  actorId: MemberId,
  memberId: MemberId
): string | null {
  const actor = activeMembers(members).find((m) => m.id === actorId);
  if (!actor || !canManageMembers(actor.role)) {
    return 'Only the owner or an admin can remove members.';
  }
  const target = members.find(
    (m) => m.id === memberId && m.household_id === actor.household_id &&
      (m.status === 'active' || m.status === 'inactive') && m.is_deleted === 0
  );
  if (!target) return 'Member not found.';
  if (target.role === 'owner') return 'The owner cannot be removed. Transfer ownership first.';
  if (activeMembers(membersOfWorkspace(members, actor.household_id)).length <= 1) return 'The last member cannot be removed.';
  return null;
}

export type MemberLifecycleAction = 'deactivate' | 'reactivate' | 'leave';

/**
 * Lifecycle transitions (#40). Deactivate/reactivate need manage_members
 * (owner/admin); leave is self-only (any non-owner active/inactive
 * member may leave; the owner must transfer ownership first). History
 * and attribution are always retained — see MEMBER_RETENTION_COPY.
 */
export function memberLifecycleError(
  members: HouseholdMember[],
  actorId: MemberId,
  memberId: MemberId,
  action: MemberLifecycleAction
): string | null {
  const target = members.find((m) => m.id === memberId);
  if (!target) return 'Member not found.';
  if (action === 'leave') {
    if (actorId !== memberId) return 'Only the member themself can leave. An owner or admin can remove them instead.';
    if (target.role === 'owner') return 'Transfer ownership before leaving — a workspace must always have an owner.';
    if (target.status !== 'active' && target.status !== 'inactive') return 'This member has already left.';
    return null;
  }
  const actor = activeMembers(members).find((m) => m.id === actorId);
  if (!actor || !canManageMembers(actor.role)) {
    return 'Only the owner or an admin can change member status.';
  }
  if (target.household_id !== actor.household_id) return 'That member is not in this workspace.';
  if (action === 'deactivate') {
    if (target.role === 'owner') return 'The owner cannot be marked inactive. Transfer ownership first.';
    if (target.status !== 'active') return 'Only an active member can be marked inactive.';
    return null;
  }
  // reactivate: inactive, left or removed all come back as active.
  if (target.status === 'active' && target.is_deleted === 0) return 'This member is already active.';
  return null;
}

/**
 * Ownership transfer (#40): only the current owner (transfer_ownership
 * capability, #36), to an active member of the same workspace. The old
 * owner becomes admin, so exactly one owner holds before and after.
 */
export function transferOwnershipError(
  members: HouseholdMember[],
  actorId: MemberId,
  newOwnerId: MemberId
): string | null {
  const actor = activeMembers(members).find((m) => m.id === actorId);
  if (!actor || actor.role !== 'owner') return 'Only the owner can transfer ownership.';
  if (newOwnerId === actorId) return 'You are already the owner.';
  const target = activeMembers(members).find((m) => m.id === newOwnerId);
  if (!target) return 'Choose an active member to become the owner.';
  if (target.household_id !== actor.household_id) return 'The new owner must be in this workspace.';
  return null;
}

/** Pure transfer: new owner promoted (never placeholder), old owner admin. */
export function applyOwnershipTransfer(
  members: HouseholdMember[],
  actorId: MemberId,
  newOwnerId: MemberId,
  at: string
): HouseholdMember[] {
  return members.map((m) => {
    if (m.id === newOwnerId) {
      return { ...m, role: 'owner' as MemberRole, is_placeholder: 0 as const, updated_at: at };
    }
    if (m.id === actorId) {
      return { ...m, role: 'admin' as MemberRole, updated_at: at };
    }
    return m;
  });
}

/** Repository write guard: the author must be an active, non-viewer member. */
export function authorWriteError(members: HouseholdMember[], authorId: MemberId): string | null {
  const author = activeMembers(members).find((m) => m.id === authorId);
  if (!author) return 'Choose a household member for this entry.';
  if (!canWrite(author.role)) {
    return `${author.display_name} is a viewer and cannot add or edit entries.`;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Legacy (v1 / pre-M1) migration: 'me' | 'spouse' -> member UUIDs     */
/* ------------------------------------------------------------------ */

type LegacyRow = Record<string, unknown> & { created_by?: unknown };

function legacyRole(role: unknown): MemberRole {
  if (role === 'owner' || role === 'admin' || role === 'member' || role === 'viewer') {
    return role;
  }
  // Legacy 'partner' (and anything unknown) becomes a normal member (D-4).
  return 'member';
}

/** Fill M1 member fields on a possibly-legacy member row. Idempotent. */
export function normalizeMemberRow(row: HouseholdMember): HouseholdMember {
  const raw = row as unknown as Record<string, unknown>;
  const { member_key: _legacyKey, ...rest } = raw;
  const removed = row.is_deleted === 1;
  return {
    ...(rest as unknown as HouseholdMember),
    role: legacyRole(row.role),
    status:
      row.status === 'inactive'
        ? 'inactive'
        : row.status === 'left'
          ? 'left'
          : row.status === 'removed' || removed
            ? 'removed'
            : 'active',
    status_changed_at:
      typeof raw.status_changed_at === 'string' ? raw.status_changed_at : null,
    // #40: left/removed memberships are soft-deleted; active/inactive are not.
    is_deleted:
      row.status === 'active' || row.status === 'inactive'
        ? 0
        : row.status === 'left' || row.status === 'removed' || removed
          ? 1
          : 0,
    color:
      typeof row.color === 'string' && row.color ? row.color : memberColorForId(row.id),
    joined_at:
      typeof row.joined_at === 'string' && row.joined_at ? row.joined_at : row.updated_at,
    auth_user_id: typeof row.auth_user_id === 'string' ? row.auth_user_id : null,
    // #34: older rows/backups (v1-v6) have no label -> empty. Placeholder
    // defaults: owner/auth-linked = uses a device; anyone else with no
    // login yet is a placeholder until marked otherwise.
    member_label:
      typeof raw.member_label === 'string' ? raw.member_label.trim() : '',
    // #35: pre-workspace rows are their own person until linked.
    person_id:
      typeof raw.person_id === 'string' && raw.person_id ? raw.person_id : row.id,
    // #36: approver pointer; older rows/backups (v1-v8) have none.
    submits_to_member_id:
      typeof raw.submits_to_member_id === 'string' && raw.submits_to_member_id
        ? raw.submits_to_member_id
        : null,
    is_placeholder:
      legacyRole(row.role) === 'owner' || typeof row.auth_user_id === 'string'
        ? 0
        : raw.is_placeholder === 0 || raw.is_placeholder === false
          ? 0
          : 1,
  };
}

/**
 * Maps legacy created_by keys to member UUIDs using the member rows
 * themselves (member_key 'me' -> that row's id), falling back to the
 * stable seed ids. Returns a mapper; non-legacy values pass through.
 */
export function legacyCreatorMapper(
  members: readonly Record<string, unknown>[]
): (createdBy: unknown) => string {
  const byKey = new Map<string, string>();
  for (const m of members) {
    if (typeof m.member_key === 'string' && typeof m.id === 'string') {
      byKey.set(m.member_key, m.id);
    }
  }
  return (createdBy: unknown): string => {
    if (createdBy === 'me') return byKey.get('me') ?? DEFAULT_OWNER_MEMBER_ID;
    if (createdBy === 'spouse') return byKey.get('spouse') ?? DEFAULT_SECOND_MEMBER_ID;
    return typeof createdBy === 'string' && createdBy ? createdBy : DEFAULT_OWNER_MEMBER_ID;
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
 * Migrates a pre-M1 snapshot (web localStorage or a v1 backup payload) to
 * the M1 shape: member UUID attribution everywhere, partner->member,
 * M1 member fields filled. Idempotent — an M1 snapshot passes through
 * unchanged in content. `changed` reports whether anything was rewritten.
 */
export function migrateLegacySnapshot(input: DatabaseSnapshot): {
  snapshot: DatabaseSnapshot;
  changed: boolean;
} {
  const raw = input as unknown as Record<string, LegacyRow[]>;
  const mapCreator = legacyCreatorMapper(raw.household_members ?? []);
  let changed = false;

  const tables: Record<string, unknown[]> = {};
  for (const table of SNAPSHOT_TABLES) {
    const rows = Array.isArray(raw[table]) ? raw[table] : [];
    tables[table] = rows.map((row) => {
      const mapped = mapCreator(row.created_by);
      let next: Record<string, unknown> = row;
      if (mapped !== row.created_by) {
        next = { ...next, created_by: mapped };
        changed = true;
      }
      if (table === 'household_members') {
        const normalized = normalizeMemberRow(next as unknown as HouseholdMember);
        if (JSON.stringify(normalized) !== JSON.stringify(next)) changed = true;
        next = normalized as unknown as Record<string, unknown>;
      }
      return next;
    });
  }

  // Exactly-one-owner repair for legacy/imported data, per workspace
  // (#35): if a workspace has no active owner, promote its earliest-joined
  // active member. (Multiple owners are left for ownerInvariantError to
  // surface rather than silently demoting.)
  const members = tables.household_members as unknown as HouseholdMember[];
  const active = activeMembers(members);
  const promoteIds = new Set<string>();
  for (const workspaceId of new Set(active.map((m) => m.household_id))) {
    const inWorkspace = active.filter((m) => m.household_id === workspaceId);
    if (!inWorkspace.some((m) => m.role === 'owner')) {
      promoteIds.add(
        [...inWorkspace].sort((a, b) => a.joined_at.localeCompare(b.joined_at))[0].id
      );
    }
  }
  if (promoteIds.size > 0) {
    tables.household_members = members.map((m) =>
      promoteIds.has(m.id) ? { ...m, role: 'owner' as MemberRole } : m
    );
    changed = true;
  }

  return { snapshot: tables as unknown as DatabaseSnapshot, changed };
}

/**
 * Migrates stored device preferences: legacy active_member_key
 * ('me'|'spouse') -> active_member_id (UUID). Idempotent.
 */
export function migrateLegacyPreferences(
  stored: Partial<DevicePreferences> & Record<string, unknown>
): Partial<DevicePreferences> {
  const { active_member_key: legacyKey, ...rest } = stored;
  const next: Partial<DevicePreferences> = { ...rest };
  if (!next.active_member_id) {
    if (legacyKey === 'spouse') next.active_member_id = DEFAULT_SECOND_MEMBER_ID;
    else if (legacyKey === 'me') next.active_member_id = DEFAULT_OWNER_MEMBER_ID;
  }
  // #35: pre-workspace installs live in the default workspace.
  if (!next.active_workspace_id) next.active_workspace_id = DEFAULT_HOUSEHOLD_ID;
  if (!next.active_member_by_workspace || typeof next.active_member_by_workspace !== 'object') {
    next.active_member_by_workspace = {};
  }
  return next;
}
