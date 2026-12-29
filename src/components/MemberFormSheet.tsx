import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useThemedStyles } from '../context/ThemeContext';
import type { HouseholdMember, MemberRole } from '../types/domain';
import { ASSIGNABLE_ROLES, roleLabel } from '../utils/members';
import { Button } from './Button';
import { Chip } from './Chip';
import { TextField } from './Fields';
import { Avatar } from './ListRow';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';

const ROLE_HELP: Record<Exclude<MemberRole, 'owner'>, string> = {
  admin: 'Can add and edit entries, and manage members on this device.',
  member: 'Can add and edit entries.',
  viewer: 'Can look, but cannot add or edit entries.',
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
  const { addMember, updateMember } = useAppData();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();
  const [name, setName] = useState(member?.display_name ?? '');
  const [role, setRole] = useState<Exclude<MemberRole, 'owner'>>(
    member && member.role !== 'owner' ? member.role : 'member'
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
          ...(isOwner ? {} : { role }),
        });
        showToast({ message: 'Member updated.' });
      } else {
        await addMember(name.trim(), role);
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
            ? 'Rename or change what this person can do on this device.'
            : 'Add someone who shares this household on this device — family invites to their own phone are not available yet.'}
        </Text>
      </View>
      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Amma, Ravi, Priya"
        error={touched && !name.trim() ? 'Give this member a name.' : null}
      />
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
