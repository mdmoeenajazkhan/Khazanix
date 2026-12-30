import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useThemedStyles } from '../context/ThemeContext';
import type { Household, WorkspaceType } from '../types/domain';
import {
  WORKSPACE_TYPES,
  WORKSPACE_TYPE_HINTS,
  WORKSPACE_TYPE_LABELS,
} from '../utils/workspaces';
import { Button } from './Button';
import { Chip } from './Chip';
import { TextField } from './Fields';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';

/**
 * Create a workspace (#35): a separate ledger for Parents, a flat, a
 * small company… Type only picks starter categories and wording; the
 * engine, members/roles and private-entry rules are the same. The
 * creator becomes its owner and the app switches to it.
 */
export function CreateWorkspaceSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { createWorkspace } = useAppData();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [type, setType] = useState<WorkspaceType>('household');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setTouched(true);
    if (!name.trim()) return;
    setSaving(true);
    try {
      const workspace = await createWorkspace(name.trim(), type);
      showToast({
        message: `${workspace.name} created. You are its owner; add members in Settings.`,
      });
      onClose();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Could not create workspace.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      title="Add a workspace"
      onClose={onClose}
      footer={
        <Button label="Create workspace" onPress={() => void save()} loading={saving} />
      }
    >
      <Text style={styles.help}>
        A workspace is a separate ledger with its own members, accounts and entries —
        for example Parents, Flat, or your small company. Money never mixes between
        workspaces, and you switch at the top of Home.
      </Text>
      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Parents, Flat, My Company"
        error={touched && !name.trim() ? 'Give the workspace a name.' : null}
      />
      <Text style={styles.label}>Kind</Text>
      <View style={styles.chipRow}>
        {WORKSPACE_TYPES.map((t) => (
          <Chip
            key={t}
            label={WORKSPACE_TYPE_LABELS[t]}
            selected={type === t}
            accessibilityLabel={`Kind ${WORKSPACE_TYPE_LABELS[t]}`}
            onPress={() => setType(t)}
          />
        ))}
      </View>
      <Text style={styles.help}>{WORKSPACE_TYPE_HINTS[type]}</Text>
      <Text style={styles.help}>
        Starter categories for this kind are added. You become the owner; the same
        person can have a different role in each workspace.
      </Text>
    </BottomSheet>
  );
}

/** Rename a workspace (owner/admin of that workspace; archived = restore first). */
export function RenameWorkspaceSheet({
  visible,
  workspace,
  onClose,
}: {
  visible: boolean;
  workspace: Household;
  onClose: () => void;
}) {
  const { renameWorkspace } = useAppData();
  const { showToast } = useToast();
  const [name, setName] = useState(workspace.name);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setTouched(true);
    if (!name.trim()) return;
    setSaving(true);
    try {
      await renameWorkspace(workspace.id, name.trim());
      showToast({ message: 'Workspace renamed.' });
      onClose();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Could not rename workspace.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      title="Rename workspace"
      onClose={onClose}
      footer={
        <Button label="Save name" onPress={() => void save()} loading={saving} />
      }
    >
      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        error={touched && !name.trim() ? 'Give the workspace a name.' : null}
      />
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    label: { ...typography.label, color: colors.textSecondary },
    help: { ...typography.body, color: colors.textMuted },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  });
