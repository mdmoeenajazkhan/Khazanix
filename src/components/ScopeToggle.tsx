import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET, radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useThemedStyles } from '../context/ThemeContext';
import type { FilterScope } from '../types/domain';
import { Avatar } from './ListRow';

/**
 * Combined / member scope control with avatars (DESIGN.md §5.1).
 * Same control, same place on Home, Ledger and Renewals.
 */
export function ScopeToggle() {
  const { scope, setScope, getMemberLabel } = useAppData();
  const styles = useThemedStyles(createStyles);
  const options: { key: FilterScope; label: string }[] = [
    { key: 'combined', label: 'Combined' },
    { key: 'me', label: getMemberLabel('me') },
    { key: 'spouse', label: getMemberLabel('spouse') },
  ];
  return (
    <View style={styles.segmented} accessibilityRole="tablist" accessibilityLabel="Whose entries to show">
      {options.map((opt) => {
        const active = opt.key === scope;
        return (
          <Pressable
            key={opt.key}
            accessibilityRole="tab"
            accessibilityLabel={opt.key === 'combined' ? 'Combined household' : opt.label}
            accessibilityState={{ selected: active }}
            onPress={() => setScope(opt.key)}
            style={({ pressed }) => [
              styles.segment,
              active && styles.segmentActive,
              pressed && styles.pressed,
            ]}
          >
            {opt.key !== 'combined' ? (
              <Avatar name={opt.label} memberKey={opt.key} size={22} />
            ) : null}
            <Text
              style={[styles.segmentLabel, active && styles.segmentLabelActive]}
              numberOfLines={1}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    segmented: {
      flexDirection: 'row',
      backgroundColor: colors.surface,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 3,
      gap: 4,
    },
    segment: {
      flex: 1,
      minHeight: MIN_TOUCH_TARGET - 6,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.pill,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    segmentActive: { backgroundColor: colors.primary },
    segmentLabel: { ...typography.label, color: colors.textMuted },
    segmentLabelActive: { color: colors.onPrimary },
    pressed: { opacity: 0.7 },
  });
