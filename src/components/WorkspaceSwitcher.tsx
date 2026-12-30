import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET, radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useThemedStyles } from '../context/ThemeContext';
import { workspaceTypeLabel } from '../utils/workspaces';
import { useToast } from './Toast';

/**
 * Workspace switcher (#35): Home / Parents / Flat / Company, each a
 * separate ledger. Invisible when only one workspace exists, so the
 * single-household flow is unchanged. Switching resets Combined/member
 * scope to Combined (AppDataContext) and restores the member who was
 * active in that workspace last time.
 */
export function WorkspaceSwitcher() {
  const {
    workspaces,
    activeWorkspace,
    showWorkspaceSwitcher,
    switchWorkspace,
  } = useAppData();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();

  if (!showWorkspaceSwitcher) return null;

  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        accessibilityLabel="Workspace"
        contentContainerStyle={styles.row}
      >
        {workspaces.map((workspace) => {
          const active = workspace.id === activeWorkspace?.id;
          const archived = workspace.status === 'archived';
          return (
            <Pressable
              key={workspace.id}
              accessibilityRole="tab"
              accessibilityLabel={`${workspace.name}, ${workspaceTypeLabel(workspace.workspace_type)}${archived ? ', archived, read-only' : ''}`}
              accessibilityState={{ selected: active }}
              onPress={() => {
                if (active) return;
                void switchWorkspace(workspace.id)
                  .then(() =>
                    showToast({
                      message: archived
                        ? `${workspace.name} is archived and read-only.`
                        : `Now showing ${workspace.name}.`,
                    })
                  )
                  .catch((err: unknown) =>
                    showToast({
                      message:
                        err instanceof Error ? err.message : 'Could not switch workspace.',
                    })
                  );
              }}
              style={({ pressed }) => [
                styles.chip,
                active && styles.chipActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name={
                  (workspace.icon as keyof typeof Ionicons.glyphMap) ?? 'home-outline'
                }
                size={16}
                color={active ? styles.chipLabelActive.color : styles.chipLabel.color}
              />
              <Text
                style={[styles.chipLabel, active && styles.chipLabelActive]}
                numberOfLines={1}
              >
                {workspace.name}
                {archived ? ' (archived)' : ''}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {activeWorkspace?.status === 'archived' ? (
        <Text style={styles.archivedNote}>
          {activeWorkspace.name} is archived and read-only. Restore it in Settings to make
          changes, or switch to another workspace above.
        </Text>
      ) : null}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', gap: spacing.sm, paddingVertical: 2 },
    chip: {
      minHeight: MIN_TOUCH_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: spacing.md,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipLabel: { ...typography.label, color: colors.textSecondary },
    chipLabelActive: { color: colors.onPrimary },
    pressed: { opacity: 0.7 },
    archivedNote: {
      ...typography.caption,
      color: colors.warning,
      marginTop: spacing.xs,
    },
  });
