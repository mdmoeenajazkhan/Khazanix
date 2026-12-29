import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { Button } from './Button';

export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle | ViewStyle[];
}) {
  const styles = useThemedStyles(createStyles);
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionHeader({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionHeaderText}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? <Text style={styles.sectionSubtitle}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

export function Badge({
  label,
  color,
  backgroundColor,
}: {
  label: string;
  color?: string;
  backgroundColor?: string;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={[styles.badge, { backgroundColor: backgroundColor ?? colors.primarySoft }]}>
      <Text style={[styles.badgeText, { color: color ?? colors.primary }]}>{label}</Text>
    </View>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  ctaLabel,
  onCtaPress,
}: {
  title: string;
  description: string;
  icon?: keyof typeof Ionicons.glyphMap;
  ctaLabel?: string;
  onCtaPress?: () => void;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.empty}>
      {icon ? <Ionicons name={icon} size={32} color={colors.textMuted} /> : null}
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyDesc}>{description}</Text>
      {ctaLabel && onCtaPress ? (
        <Button label={ctaLabel} onPress={onCtaPress} variant="secondary" />
      ) : null}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.card,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.lg,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    sectionHeaderText: { flex: 1 },
    sectionTitle: { ...typography.heading, color: colors.text },
    sectionSubtitle: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
    badge: {
      paddingHorizontal: spacing.sm,
      paddingVertical: 3,
      borderRadius: radius.pill,
      alignSelf: 'flex-start',
    },
    badgeText: { ...typography.caption, fontWeight: '600' },
    empty: {
      backgroundColor: colors.surface,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border,
      borderStyle: 'dashed',
      padding: spacing.xl,
      alignItems: 'center',
      gap: spacing.sm,
    },
    emptyTitle: { ...typography.bodyStrong, color: colors.text, textAlign: 'center' },
    emptyDesc: { ...typography.body, color: colors.textMuted, textAlign: 'center' },
  });
