import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useThemedStyles } from '../context/ThemeContext';
import type { HouseholdMember, MemberRole } from '../types/domain';
import { ASSIGNABLE_ROLES, memberProfileSummary, roleLabel } from '../utils/members';
import { Button } from './Button';
import { Chip } from './Chip';
import { TextField } from './Fields';
import { Avatar } from './ListRow';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';

const ROLE_HELP: Record<Exclude<MemberRole, 'owner'>, string> = {
  admin: 'Can add and edit entries, manage members and this workspace, import backups, and see the activity log.',
  member: 'Can add entries and edit shared entries. Cannot manage members, import backups, or see the activity log.',
  viewer: 'Can look, but cannot add, edit, import or export anything.',
};

/**
 * Add / edit a local household member (M1). Members live on this device
 * only until invites + sync land (M2/M3); roles gate this device and are
 * not account security. The owner's role cannot be changed and no second
 * owner can be created.
 */
export function MemberFormSheet({
  visible,
  member,
  onClose,
}: {
  visible: boolean;
  /** When set, edits this member; otherwise adds a new one. */
  member?: HouseholdMember | null;
  onClose: () => void;
}) {
  const { addMember, updateMember, members } = useAppData();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();
  const [name, setName] = useState(member?.display_name ?? '');
  const [memberLabel, setMemberLabel] = useState(member?.member_label ?? '');
  // Placeholder by default for a new person: in the ledger, no login yet.
  const [isPlaceholder, setIsPlaceholder] = useState(member ? member.is_placeholder === 1 : true);
  const [role, setRole] = useState<Exclude<MemberRole, 'owner'>>(
    member && member.role !== 'owner' ? member.role : 'member'
  );
  const [submitsTo, setSubmitsTo] = useState<string | null>(
    member?.submits_to_member_id ?? null
  );
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const isOwner = member?.role === 'owner';

  // Parents mount this sheet only while open, so state starts fresh.

  const save = async () => {
    setTouched(true);
    if (!name.trim()) return;
    setSaving(true);
    try {
      if (member) {
        await updateMember(member.id, {
          display_name: name.trim(),
          member_label: memberLabel.trim(),
          submits_to_member_id: submitsTo,
          ...(isOwner ? {} : { role, is_placeholder: isPlaceholder ? 1 : 0 }),
        });
        showToast({ message: 'Member updated.' });
      } else {
        await addMember(name.trim(), role, {
          member_label: memberLabel.trim(),
          is_placeholder: isPlaceholder ? 1 : 0,
          submits_to_member_id: submitsTo,
        });
        showToast({ message: `${name.trim()} added to this household on this device.` });
      }
      onClose();
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : 'Could not save member.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      title={member ? 'Edit member' : 'Add member'}
      onClose={onClose}
      footer={
        <Button
          label={member ? 'Save member' : 'Add member'}
          onPress={() => void save()}
          loading={saving}
        />
      }
    >
      <View style={styles.avatarRow}>
        <Avatar name={name || '?'} color={member?.color} size={44} />
        <Text style={styles.help}>
          {member
            ? memberProfileSummary(member)
            : 'Add any person by name — a parent, child, flatmate or anyone else. Invites to their own phone are not available yet.'}
        </Text>
      </View>
      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Amma, Ravi, Priya"
        error={touched && !name.trim() ? 'Give this member a name.' : null}
      />
      <TextField
        label="Label (optional)"
        value={memberLabel}
        onChangeText={setMemberLabel}
        placeholder="e.g. Amma, Flatmate, Accounts"
      />
      <Text style={styles.help}>
        A label is just a reminder for you. It does not change what this person can see or do.
      </Text>
      {!isOwner ? (
        <>
          <Text style={styles.label}>Does this person use the app?</Text>
          <View style={styles.chipRow}>
            <Chip
              label="No login yet"
              selected={isPlaceholder}
              accessibilityLabel="No login yet — entries can be added for them on this device"
              onPress={() => setIsPlaceholder(true)}
            />
            <Chip
              label="Uses this device"
              selected={!isPlaceholder}
              accessibilityLabel="Uses this device"
              onPress={() => setIsPlaceholder(false)}
            />
          </View>
          <Text style={styles.help}>
            {isPlaceholder
              ? 'They are in the ledger without a login. You can add entries, budgets and goals for them here.'
              : 'They share this device and can be picked as the active member.'}
          </Text>
        </>
      ) : null}
      <Text style={styles.label}>Submits to (approver, optional)</Text>
      <View style={styles.chipRow}>
        <Chip
          label="No approver"
          selected={submitsTo === null}
          accessibilityLabel="No approver"
          onPress={() => setSubmitsTo(null)}
        />
        {members
          .filter((m) => m.id !== member?.id)
          .map((m) => (
            <Chip
              key={m.id}
              label={m.display_name}
              selected={submitsTo === m.id}
              accessibilityLabel={`Submits to ${m.display_name}`}
              onPress={() => setSubmitsTo(m.id)}
            />
          ))}
      </View>
      <Text style={styles.help}>
        For teams: who this person&apos;s entries would go to for approval. Approval
        itself is not available yet — this only records who approves whom.
      </Text>
      <Text style={styles.label}>Role</Text>
      {isOwner ? (
        <Text style={styles.help}>
          Owner — the primary user. The owner&apos;s role cannot be changed.
        </Text>
      ) : (
        <>
          <View style={styles.chipRow}>
            {ASSIGNABLE_ROLES.map((r) => (
              <Chip
                key={r}
                label={roleLabel(r)}
                selected={role === r}
                accessibilityLabel={`Role ${roleLabel(r)}`}
                onPress={() => setRole(r)}
              />
            ))}
          </View>
          <Text style={styles.help}>{ROLE_HELP[role]}</Text>
        </>
      )}
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    avatarRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    label: { ...typography.label, color: colors.textSecondary },
    help: { ...typography.body, color: colors.textMuted, flex: 1 },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  });
