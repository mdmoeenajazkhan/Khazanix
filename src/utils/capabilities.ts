import type {
  HouseholdMember,
  MemberId,
  MemberRole,
  SyncMetadata,
} from '../types/domain';

/**
 * Capability matrix (#36) — the single source of truth for who may do
 * what in a workspace. Both repositories enforce it on every write path
 * (including CSV/backup import and recurring confirm); the UI mirrors it
 * (hide/disable + a plain reason). Documented for users in
 * docs/SCHEMA.md ("Capability matrix") and docs/PRD.md.
 *
 * Audit of pre-#36 behaviour (preserved unless noted):
 * - Any non-viewer could edit/delete any SHARED entry/renewal/vault item
 *   (household flow: spouses fix each other's entries) — kept for
 *   `member` as edit/delete-shared. Private rows were hidden outside
 *   the creator's scope in the UI but the repository took no actor at
 *   all for edit/delete; #36 closes that: private = creator only, for
 *   every role including owner/admin.
 * - Members could manage household budgets/goals and their own personal
 *   ones; owner/admin could also set up personal ones for placeholder
 *   members (#34) — kept (see budgets.ts/goals.ts scoped rules).
 * - Export, backup import and sample-data load/clear were ungated (a
 *   viewer could import a backup over the household) — narrowed:
 *   export needs a writing role, backup import and sample data need
 *   owner/admin. CSV entry import stays member-and-above.
 * - Owner/admin could archive/restore a workspace (#35) — kept for
 *   admin; ownership transfer is owner-only groundwork (#40 builds it).
 * - `approve_entries` is groundwork for #38: owner/admin hold it today;
 *   the submits-to pointer can name any active member, and #38 decides
 *   how a designated approver is granted the action. No workflow yet.
 *
 * Local roles gate this device only — anyone who can unlock the app can
 * switch the active member. Real enforcement arrives with accounts +
 * RLS (#23/#37); this matrix is what those policies will mirror.
 */

export type CapabilityAction =
  | 'add_entry'
  | 'edit_own_entry'
  | 'edit_shared_entry'
  | 'delete_own_entry'
  | 'delete_shared_entry'
  | 'export_backup'
  | 'import_entries'
  | 'import_backup'
  | 'manage_members'
  | 'manage_workspace'
  | 'archive_workspace'
  | 'manage_budgets_goals'
  | 'manage_sample_data'
  | 'view_audit_log'
  | 'approve_entries'
  | 'transfer_ownership';

export const CAPABILITY_ACTIONS: CapabilityAction[] = [
  'add_entry',
  'edit_own_entry',
  'edit_shared_entry',
  'delete_own_entry',
  'delete_shared_entry',
  'export_backup',
  'import_entries',
  'import_backup',
  'manage_members',
  'manage_workspace',
  'archive_workspace',
  'manage_budgets_goals',
  'manage_sample_data',
  'view_audit_log',
  'approve_entries',
  'transfer_ownership',
];

const ALL: Record<CapabilityAction, boolean> = {
  add_entry: true,
  edit_own_entry: true,
  edit_shared_entry: true,
  delete_own_entry: true,
  delete_shared_entry: true,
  export_backup: true,
  import_entries: true,
  import_backup: true,
  manage_members: true,
  manage_workspace: true,
  archive_workspace: true,
  manage_budgets_goals: true,
  manage_sample_data: true,
  view_audit_log: true,
  approve_entries: true,
  transfer_ownership: true,
};

/** Role x action matrix. Viewer is read-only for everything. */
export const CAPABILITY_MATRIX: Record<MemberRole, Record<CapabilityAction, boolean>> = {
  owner: { ...ALL },
  admin: { ...ALL, transfer_ownership: false },
  member: {
    ...ALL,
    import_backup: false,
    manage_members: false,
    manage_workspace: false,
    archive_workspace: false,
    manage_sample_data: false,
    view_audit_log: false,
    approve_entries: false,
    transfer_ownership: false,
  },
  viewer: {
    add_entry: false,
    edit_own_entry: false,
    edit_shared_entry: false,
    delete_own_entry: false,
    delete_shared_entry: false,
    export_backup: false,
    import_entries: false,
    import_backup: false,
    manage_members: false,
    manage_workspace: false,
    archive_workspace: false,
    manage_budgets_goals: false,
    manage_sample_data: false,
    view_audit_log: false,
    approve_entries: false,
    transfer_ownership: false,
  },
};

/** Plain-language reason shown when an action is refused. */
export const CAPABILITY_REASONS: Record<CapabilityAction, string> = {
  add_entry: 'Viewers can look, but cannot add entries.',
  edit_own_entry: 'Viewers can look, but cannot edit entries.',
  edit_shared_entry: 'Only entries you added, or shared entries, can be changed by you.',
  delete_own_entry: 'Viewers can look, but cannot delete entries.',
  delete_shared_entry: 'Only entries you added, or shared entries, can be deleted by you.',
  export_backup: 'Viewers cannot export backups or spreadsheets.',
  import_entries: 'Viewers cannot import entries.',
  import_backup: 'Only the owner or an admin can import a backup.',
  manage_members: 'Only the owner or an admin can add or change members.',
  manage_workspace: 'Only the owner or an admin of this workspace can change it.',
  archive_workspace: 'Only the owner or an admin of this workspace can archive or restore it.',
  manage_budgets_goals: 'Viewers can look, but cannot change budgets or goals.',
  manage_sample_data: 'Only the owner or an admin can load or clear sample data.',
  view_audit_log: 'Only the owner or an admin can see the activity log.',
  approve_entries: 'Only the owner or an admin can approve entries.',
  transfer_ownership: 'Only the owner can transfer ownership.',
};

export function hasCapability(
  role: MemberRole | undefined | null,
  action: CapabilityAction
): boolean {
  return !!role && CAPABILITY_MATRIX[role][action] === true;
}

function activeMember(
  members: HouseholdMember[],
  memberId: MemberId
): HouseholdMember | undefined {
  return members.find(
    (m) => m.id === memberId && m.is_deleted === 0 && m.status === 'active'
  );
}

/**
 * Repository guard: the actor must be an active member (of the row's
 * workspace, when given) holding `action`. Returns a plain error or null.
 */
export function actorCapabilityError(
  members: HouseholdMember[],
  actorId: MemberId,
  action: CapabilityAction,
  workspaceId?: string
): string | null {
  const actor = activeMember(members, actorId);
  if (!actor) return 'Choose a household member first.';
  if (workspaceId && actor.household_id !== workspaceId) {
    return 'That member is not in this workspace. Switch workspace first.';
  }
  if (!hasCapability(actor.role, action)) {
    return actor.role === 'viewer'
      ? `${actor.display_name} is a viewer. ${CAPABILITY_REASONS[action]}`
      : CAPABILITY_REASONS[action];
  }
  return null;
}

/**
 * Edit/delete guard for one existing row (entry, renewal, vault item,
 * recurring template, contribution…):
 * - private row: creator only — no role, not even owner/admin, may
 *   change another member's private record;
 * - own shared row: edit_own/delete_own;
 * - someone else's shared row: edit_shared/delete_shared (member and
 *   above, preserving the household fix-each-other's-entries flow).
 */
export function rowWriteError(
  members: HouseholdMember[],
  actorId: MemberId,
  row: Pick<SyncMetadata, 'created_by' | 'household_id' | 'visibility'>,
  verb: 'edit' | 'delete'
): string | null {
  const actor = activeMember(members, actorId);
  if (!actor) return 'Choose a household member first.';
  if (actor.household_id !== row.household_id) {
    return 'That record is in another workspace. Switch workspace first.';
  }
  if (row.visibility === 'private' && row.created_by !== actorId) {
    return verb === 'edit'
      ? 'That is a private record — only the member who added it can change it.'
      : 'That is a private record — only the member who added it can delete it.';
  }
  const own = row.created_by === actorId;
  const action: CapabilityAction =
    verb === 'edit'
      ? own
        ? 'edit_own_entry'
        : 'edit_shared_entry'
      : own
        ? 'delete_own_entry'
        : 'delete_shared_entry';
  if (!hasCapability(actor.role, action)) {
    return actor.role === 'viewer'
      ? `${actor.display_name} is a viewer. ${CAPABILITY_REASONS[action]}`
      : CAPABILITY_REASONS[action];
  }
  return null;
}

/**
 * Approver pointer validation (#36): submits-to must be an active member
 * of the same workspace, never the member themself, and must not create
 * a cycle (A submits to B submits to … submits to A). Null clears it.
 * `memberId` may be a not-yet-created id when adding (then only the
 * same-workspace/self checks can apply).
 */
export function approverError(
  members: HouseholdMember[],
  memberId: MemberId,
  submitsToMemberId: MemberId | null | undefined,
  workspaceId: string
): string | null {
  if (submitsToMemberId === null || submitsToMemberId === undefined) return null;
  if (submitsToMemberId === memberId) {
    return 'A member cannot submit to themself. Choose someone else.';
  }
  const target = activeMember(members, submitsToMemberId);
  if (!target) return 'Choose an approver who is still a member.';
  if (target.household_id !== workspaceId) {
    return 'The approver must be in the same workspace.';
  }
  // Walk the chain from the proposed approver; reaching memberId = cycle.
  const byId = new Map(members.map((m) => [m.id, m]));
  const seen = new Set<MemberId>();
  let cursor: MemberId | null | undefined = submitsToMemberId;
  while (cursor) {
    if (cursor === memberId) {
      return 'That would make a circle of approvers. Choose someone else.';
    }
    if (seen.has(cursor)) break; // pre-existing loop elsewhere; stop.
    seen.add(cursor);
    cursor = byId.get(cursor)?.submits_to_member_id ?? null;
  }
  return null;
}

/**
 * Personal-record guard (budgets/goals/wealth/snapshots, #18/#22/#34):
 * household records (member_id null) need manage_budgets_goals; a
 * personal record can be changed only by that member, except owner/admin
 * setting one up for a placeholder member who has no login yet.
 */
export function scopedRecordWriteError(
  members: HouseholdMember[],
  actorId: MemberId,
  memberId: MemberId | null,
  noun: string
): string | null {
  const capability = actorCapabilityError(members, actorId, 'manage_budgets_goals');
  if (capability) return capability;
  if (memberId === null || memberId === actorId) return null;
  const actor = activeMember(members, actorId);
  const target = activeMember(members, memberId);
  if (target && actor && target.household_id !== actor.household_id) {
    return 'That member is not in this workspace.';
  }
  const placeholderSetup =
    !!target &&
    target.is_placeholder === 1 &&
    !target.auth_user_id &&
    hasCapability(actor?.role, 'manage_members');
  return placeholderSetup ? null : `Only that member can change their personal ${noun}.`;
}
