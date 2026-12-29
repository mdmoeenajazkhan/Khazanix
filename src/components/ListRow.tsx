import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View, type TextStyle } from 'react-native';

import {
  MIN_TOUCH_TARGET,
  radius,
  spacing,
  typography,
  type ThemeColors,
} from '../constants/theme';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { formatCurrency } from '../utils/finance';
import { memberColorForId } from '../utils/members';

/**
 * Member avatar. Colour comes from the member's palette colour when known,
 * else deterministically from the member id (M1 N-member palette).
 */
export function Avatar({
  name,
  color,
  memberId,
  size = 36,
}: {
  name: string;
  color?: string;
  memberId?: string;
  size?: number;
}) {
  const { colors } = useTheme();
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('') || '?';
  const background = color ?? (memberId ? memberColorForId(memberId) : colors.primary);
  const foreground = color || memberId ? colors.white : colors.onPrimary;
  return (
    <View
      accessibilityLabel={name}
      style={{
        width: size,
        height: size,
        borderRadius: radius.pill,
        backgroundColor: background,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: foreground, fontWeight: '700', fontSize: Math.max(12, size * 0.38) }}>
        {initials}
      </Text>
    </View>
  );
}

/**
 * Money amount with tabular numerals. Income/expense carry a +/− sign as well
 * as colour (never colour alone); shrinks to fit instead of truncating.
 */
export function MoneyText({
  amount,
  currencySymbol = '₹',
  signed = false,
  tone,
  style,
}: {
  amount: number;
  currencySymbol?: string;
  signed?: boolean;
  tone?: 'income' | 'expense' | 'default';
  style?: TextStyle;
}) {
  const { colors } = useTheme();
  const resolvedTone = tone ?? (signed ? (amount >= 0 ? 'income' : 'expense') : 'default');
  const color =
    resolvedTone === 'income'
      ? colors.income
      : resolvedTone === 'expense'
        ? colors.expense
        : colors.text;
  const sign = signed ? (amount >= 0 ? '+' : '−') : amount < 0 ? '−' : '';
  const formatted = formatCurrency(Math.abs(amount), currencySymbol);
  return (
    <Text
      style={[{ ...typography.bodyStrong, color, fontVariant: ['tabular-nums'] }, style]}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.7}
    >
      {sign}
      {formatted}
    </Text>
  );
}

/** Standard list row: leading icon/avatar, title + meta, trailing content. */
export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  onPress,
  accessibilityLabel,
}: {
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const styles = useThemedStyles(createStyles);
  const body = (
    <>
      {leading}
      <View style={styles.rowText}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.rowSubtitle} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing}
    </>
  );
  if (!onPress) return <View style={styles.row}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
}

/** Determinate progress bar (category share, reserve progress). */
export function ProgressBar({
  fraction,
  color,
  accessibilityLabel,
}: {
  fraction: number;
  color?: string;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const clamped = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return (
    <View
      style={styles.progressTrack}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
    >
      <View
        style={[
          styles.progressFill,
          { width: `${clamped * 100}%`, backgroundColor: color ?? colors.primary },
        ]}
      />
    </View>
  );
}

/** Loading placeholder block. */
export function Skeleton({ height = 72, label = 'Loading' }: { height?: number; label?: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View
      style={[styles.skeleton, { height }]}
      accessibilityLabel={label}
      accessibilityRole="progressbar"
    />
  );
}

/** Chevron for tappable rows. */
export function RowChevron() {
  const { colors } = useTheme();
  return <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />;
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: {
      minHeight: MIN_TOUCH_TARGET + 12,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.sm,
    },
    rowText: { flex: 1 },
    rowTitle: { ...typography.bodyStrong, color: colors.text },
    rowSubtitle: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
    pressed: { opacity: 0.7 },
    progressTrack: {
      height: 8,
      borderRadius: radius.pill,
      backgroundColor: colors.cardElevated,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', borderRadius: radius.pill },
    skeleton: {
      borderRadius: radius.lg,
      backgroundColor: colors.cardElevated,
      borderWidth: 1,
      borderColor: colors.border,
      opacity: 0.7,
    },
  });
