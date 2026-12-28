import { Pressable, StyleSheet, Text, View } from 'react-native';

import { theme } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import type { FilterScope } from '../types/domain';

export function ScopeToggle() {
  const { scope, setScope, getMemberLabel } = useAppData();

  const options: { key: FilterScope; label: string }[] = [
    { key: 'combined', label: 'Combined' },
    { key: 'me', label: getMemberLabel('me') },
    { key: 'spouse', label: getMemberLabel('spouse') },
  ];

  return (
    <View style={styles.container} accessibilityRole="tablist">
      {options.map((opt) => {
        const active = scope === opt.key;
        return (
          <Pressable
            key={opt.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => setScope(opt.key)}
            style={[styles.pill, active && styles.pillActive]}
          >
            <Text style={[styles.label, active && styles.labelActive]} numberOfLines={1}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: 3,
    gap: 4,
  },
  pill: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillActive: {
    backgroundColor: theme.colors.primaryDark,
  },
  label: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: '600',
  },
  labelActive: {
    color: theme.colors.white,
  },
});
