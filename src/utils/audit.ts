import type {
  AuditAction,
  AuditLogEntry,
  AuditTargetType,
  HouseholdMember,
  MemberId,
} from '../types/domain';
import { hasCapability } from './capabilities';

/**
 * Append-only audit log (#36): who changed members/workspaces, and when
 * a backup left or entered the device. Owner/admin can read it in
 * Settings (per workspace); nobody can edit or delete a row through the
 * UI or the repository API — there is deliberately no update/delete
 * method, and backup import merges rows by union (never removes one).
 *
 * Privacy: a row records the actor, the kind of event, the target
 * member/workspace id and a short detail (role names, export scope).
 * It never carries entry titles, amounts, notes or account details, so
 * the log itself is safe to include in backups and to show an admin who
 * must still never see another member's private entries.
 */

export function buildAuditEntry(input: {
  id: string;
  workspaceId: string;
  actorId: MemberId;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId?: string | null;
  detail?: string | null;
  at: string;
}): AuditLogEntry {
  return {
    id: input.id,
    household_id: input.workspaceId,
    created_by: input.actorId,
    updated_at: input.at,
    is_deleted: 0,
    visibility: 'shared',
    action: input.action,
    target_type: input.targetType,
    target_id: input.targetId ?? null,
    detail: input.detail?.trim() ? input.detail.trim().slice(0, 120) : null,
  };
}

/** Fill #36 fields on a possibly-older/foreign audit row; null = drop it. */
export function normalizeAuditRow(row: AuditLogEntry): AuditLogEntry | null {
  const raw = row as unknown as Record<string, unknown>;
  const actions: AuditAction[] = [
    'member_added',
    'member_role_changed',
    'member_removed',
    'member_deactivated',
    'member_reactivated',
    'member_left',
    'ownership_transferred',
    'member_approver_changed',
    'workspace_created',
    'workspace_archived',
    'workspace_restored',
    'backup_exported',
    'backup_imported',
  ];
  if (!actions.includes(raw.action as AuditAction)) return null;
  return {
    ...row,
    target_type:
      raw.target_type === 'member' || raw.target_type === 'workspace'
        ? raw.target_type
        : 'backup',
    target_id: typeof raw.target_id === 'string' ? raw.target_id : null,
    detail: typeof raw.detail === 'string' ? raw.detail.slice(0, 120) : null,
    // Append-only: a tombstone for an audit row is never honoured.
    is_deleted: 0,
  };
}

/**
 * Append-only merge for backup import: union by id. Existing rows are
 * kept exactly as they are (an import can add history, never rewrite or
 * remove it); incoming rows that are already known are ignored.
 */
export function mergeAuditLog(
  local: AuditLogEntry[],
  incoming: AuditLogEntry[]
): AuditLogEntry[] {
  const byId = new Map<string, AuditLogEntry>();
  for (const row of local ?? []) {
    const normalized = normalizeAuditRow(row);
    if (normalized) byId.set(normalized.id, normalized);
  }
  for (const row of incoming ?? []) {
    const normalized = normalizeAuditRow(row);
    if (normalized && !byId.has(normalized.id)) byId.set(normalized.id, normalized);
  }
  return [...byId.values()].sort(
    (a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id)
  );
}

/** Rows one actor may see: owner/admin of that workspace only, newest first. */
export function visibleAuditLog(
  rows: AuditLogEntry[],
  actor: HouseholdMember | null | undefined,
  workspaceId: string
): AuditLogEntry[] {
  if (!actor || actor.household_id !== workspaceId) return [];
  if (!hasCapability(actor.role, 'view_audit_log')) return [];
  return (rows ?? [])
    .filter((r) => r.household_id === workspaceId && r.is_deleted === 0)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id));
}

/** Plain-language line for Settings, e.g. "Asha added Ravi as member". */
export function auditEntryText(
  entry: AuditLogEntry,
  nameOf: (memberId: MemberId) => string,
  workspaceName?: string
): string {
  const actor = nameOf(entry.created_by);
  const target = entry.target_id ? nameOf(entry.target_id) : '';
  switch (entry.action) {
    case 'member_added':
      return `${actor} added ${target}${entry.detail ? ` as ${entry.detail}` : ''}`;
    case 'member_role_changed':
      return `${actor} changed ${target}'s role${entry.detail ? ` (${entry.detail})` : ''}`;
    case 'member_removed':
      return `${actor} removed ${target}`;
    case 'member_deactivated':
      return `${actor} marked ${target} inactive`;
    case 'member_reactivated':
      return `${actor} brought ${target} back as active`;
    case 'member_left':
      return `${target} left this workspace`;
    case 'ownership_transferred':
      return `${actor} transferred ownership to ${target}`;
    case 'member_approver_changed':
      return entry.detail
        ? `${actor} set ${target} to submit to ${nameOf(entry.detail)}`
        : `${actor} cleared ${target}'s approver`;
    case 'workspace_created':
      return `${actor} created ${workspaceName ?? 'this workspace'}`;
    case 'workspace_archived':
      return `${actor} archived ${workspaceName ?? 'this workspace'} (read-only)`;
    case 'workspace_restored':
      return `${actor} restored ${workspaceName ?? 'this workspace'}`;
    case 'backup_exported':
      return `${actor} exported a backup${entry.detail ? ` (${entry.detail})` : ''}`;
    case 'backup_imported':
      return `${actor} imported a backup${entry.detail ? ` (${entry.detail})` : ''}`;
  }
}
