import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { MIN_TOUCH_TARGET, radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useThemedStyles } from '../context/ThemeContext';
import type { FilterScope } from '../types/domain';
import { Avatar } from './ListRow';

/**
 * Combined / per-member scope control (M1 N-member). Combined shows shared
 * entries only — every member's private entries stay hidden there (D-7).
 * Scrolls horizontally when the household has more than two members.
 * Same control, same place on Home, Ledger and Renewals.
 */
export function ScopeToggle() {
  const { scope, setScope, members } = useAppData();
  const styles = useThemedStyles(createStyles);
  const options: { key: FilterScope; label: string; color?: string; hint?: string }[] = [
    { key: 'combined', label: 'Combined' },
    ...members.map((m) => ({
      key: m.id as FilterScope,
      label: m.display_name,
      color: m.color,
      hint: m.member_label?.trim() ? `${m.display_name}, ${m.member_label.trim()}` : m.display_name,
    })),
  ];
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      accessibilityLabel="Whose entries to show"
      contentContainerStyle={styles.segmented}
    >
      {options.map((opt) => {
        const active = opt.key === scope;
        return (
          <Pressable
            key={opt.key}
            accessibilityRole="tab"
            accessibilityLabel={opt.key === 'combined' ? 'Combined household' : (opt.hint ?? opt.label)}
            accessibilityState={{ selected: active }}
            onPress={() => setScope(opt.key)}
            style={({ pressed }) => [
              styles.segment,
              active && styles.segmentActive,
              pressed && styles.pressed,
            ]}
          >
            {opt.key !== 'combined' ? (
              <Avatar name={opt.label} color={opt.color} size={22} />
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
    </ScrollView>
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
      flexGrow: 1,
    },
    segment: {
      flexGrow: 1,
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
