import { StyleSheet, Text, View } from 'react-native';

import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { MonthlyCashFlow } from '../utils/finance';
import { MoneyText } from './ListRow';

export interface DonutSlice {
  label: string;
  amount: number;
  color: string;
}

const DOT_COUNT = 48;
const DONUT_SIZE = 132;
const DOT_SIZE = 11;

/**
 * Category donut built from plain Views (decision D5: custom charts, no
 * chart library, no react-native-svg dependency). Dots around the ring are
 * coloured by each slice's share; the centre carries the period total and
 * the legend beside it (rendered by the caller) carries exact values, so
 * meaning is never colour-only.
 */
export function DonutChart({
  slices,
  centreLabel,
  centreAmount,
  currencySymbol,
}: {
  slices: DonutSlice[];
  centreLabel: string;
  centreAmount: number;
  currencySymbol: string;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.amount), 0);
  const radius = (DONUT_SIZE - DOT_SIZE) / 2;

  const dots = Array.from({ length: DOT_COUNT }, (_, i) => {
    const fraction = (i + 0.5) / DOT_COUNT;
    let cumulative = 0;
    let color = colors.cardElevated;
    if (total > 0) {
      for (const slice of slices) {
        cumulative += Math.max(0, slice.amount) / total;
        if (fraction <= cumulative) {
          color = slice.color;
          break;
        }
      }
    }
    const angle = (i / DOT_COUNT) * Math.PI * 2 - Math.PI / 2;
    return {
      key: i,
      left: radius + radius * Math.cos(angle),
      top: radius + radius * Math.sin(angle),
      color,
    };
  });

  const summary =
    total > 0
      ? slices
          .map((s) => `${s.label} ${Math.round((s.amount / total) * 100)} percent`)
          .join(', ')
      : 'No spend in this period';

  return (
    <View
      style={styles.donut}
      accessibilityRole="image"
      accessibilityLabel={`Spend by category: ${summary}`}
    >
      {dots.map((dot) => (
        <View
          key={dot.key}
          style={[
            styles.dot,
            { left: dot.left, top: dot.top, backgroundColor: dot.color },
          ]}
        />
      ))}
      <View style={styles.donutCentre}>
        <Text style={styles.centreLabel}>{centreLabel}</Text>
        <MoneyText amount={centreAmount} currencySymbol={currencySymbol} style={typography.heading} />
      </View>
    </View>
  );
}

/**
 * Six-month income vs expense bars, plain Views (D5). Each month shows two
 * bars scaled to the busiest month; values are in the accessibility label
 * and the legend, never colour-only.
 */
export function CashFlowBars({
  series,
  currencySymbol,
}: {
  series: MonthlyCashFlow[];
  currencySymbol: string;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const max = Math.max(1, ...series.flatMap((m) => [m.income, m.expenses]));
  const BAR_MAX_HEIGHT = 88;

  return (
    <View>
      <View style={styles.barsRow}>
        {series.map((month) => (
          <View
            key={month.monthKey}
            style={styles.barGroup}
            accessibilityLabel={`${month.label}: income ${month.income}, spent ${month.expenses}`}
          >
            <View style={styles.barPair}>
              <View
                style={[
                  styles.bar,
                  {
                    height: Math.max(3, (month.income / max) * BAR_MAX_HEIGHT),
                    backgroundColor: colors.income,
                  },
                ]}
              />
              <View
                style={[
                  styles.bar,
                  {
                    height: Math.max(3, (month.expenses / max) * BAR_MAX_HEIGHT),
                    backgroundColor: colors.expense,
                  },
                ]}
              />
            </View>
            <Text style={styles.barLabel}>{month.label}</Text>
          </View>
        ))}
      </View>
      <View style={styles.legendRow}>
        <View style={[styles.legendDot, { backgroundColor: colors.income }]} />
        <Text style={styles.legendText}>Income</Text>
        <View style={[styles.legendDot, { backgroundColor: colors.expense }]} />
        <Text style={styles.legendText}>Spent</Text>
        <Text style={styles.legendHint}>Last 6 months · {currencySymbol}</Text>
      </View>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    donut: { width: DONUT_SIZE, height: DONUT_SIZE, alignSelf: 'center' },
    dot: {
      position: 'absolute',
      width: DOT_SIZE,
      height: DOT_SIZE,
      borderRadius: DOT_SIZE / 2,
    },
    donutCentre: {
      position: 'absolute',
      left: DOT_SIZE + spacing.sm,
      right: DOT_SIZE + spacing.sm,
      top: 0,
      bottom: 0,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    centreLabel: { ...typography.caption, color: colors.textMuted, textAlign: 'center' },
    barsRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      justifyContent: 'space-between',
      gap: spacing.sm,
      paddingTop: spacing.sm,
    },
    barGroup: { flex: 1, alignItems: 'center', gap: 6 },
    barPair: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 3,
      height: 92,
    },
    bar: { width: 12, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
    barLabel: { ...typography.caption, color: colors.textMuted, fontWeight: '600' },
    legendRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: spacing.sm,
    },
    legendDot: { width: 10, height: 10, borderRadius: 5 },
    legendText: { ...typography.caption, color: colors.textSecondary, fontWeight: '600' },
    legendHint: { ...typography.caption, color: colors.textMuted, marginLeft: 'auto' },
  });
