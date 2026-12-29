import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '../components/Button';
import { MoneyText, ProgressBar } from '../components/ListRow';
import { QuickAddModal } from '../components/QuickAddModal';
import { AppHeader, Screen } from '../components/Screen';
import { ScopeToggle } from '../components/ScopeToggle';
import { Badge, Card, EmptyState, SectionHeader } from '../components/UiPrimitives';
import { radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import {
  computeDashboardMetrics,
  daysUntilDate,
  formatCurrency,
  formatShortDate,
  monthlyReserveForRenewal,
} from '../utils/finance';

export function DashboardScreen() {
  const {
    household,
    transactions,
    renewals,
    categories,
    scope,
    currencySymbol,
    currencyCode,
    hasSampleData,
    getMemberLabel,
  } = useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const metrics = useMemo(
    () => computeDashboardMetrics(transactions, renewals, categories, scope),
    [transactions, renewals, categories, scope]
  );
  const fmt = (value: number) => formatCurrency(value, currencySymbol, currencyCode);

  const kpis = [
    {
      label: 'Income',
      icon: 'arrow-down-circle-outline' as const,
      color: colors.income,
      amount: metrics.totalIncome,
      signed: true,
      hint: scope === 'combined' ? 'Household inflow' : `${getMemberLabel(scope)} inflow`,
    },
    {
      label: 'Expenses',
      icon: 'arrow-up-circle-outline' as const,
      color: colors.expense,
      amount: -metrics.totalExpenses,
      signed: true,
      hint: 'Logged active spends',
    },
    {
      label: 'Net Cash Flow',
      icon: 'wallet-outline' as const,
      color: metrics.netCashFlow >= 0 ? colors.primary : colors.expense,
      amount: metrics.netCashFlow,
      signed: true,
      hint: metrics.netCashFlow >= 0 ? 'Positive surplus' : 'Over income',
    },
    {
      label: 'Set aside monthly',
      icon: 'shield-checkmark-outline' as const,
      color: colors.reserve,
      amount: metrics.monthlyReserveNeeded,
      signed: false,
      hint: 'For annual bills, per month',
    },
  ];

  return (
    <Screen>
      <AppHeader
        title={household?.name ?? 'Family Finance'}
        subtitle="Stored on this device"
        right={
          <Button
            label="Quick Add"
            icon="add"
            accessibilityLabel="Quick add transaction"
            onPress={() => setQuickAddOpen(true)}
          />
        }
      />
      <ScopeToggle />
      {hasSampleData ? (
        <View style={styles.sampleBanner}>
          <Ionicons name="sparkles-outline" size={16} color={colors.warning} />
          <Text style={styles.sampleBannerText}>
            Showing sample data. Clear anytime in Settings.
          </Text>
        </View>
      ) : null}

      <View style={styles.kpiGrid}>
        {kpis.map((kpi) => (
          <Card key={kpi.label} style={styles.kpiCard}>
            <View style={styles.kpiHeader}>
              <Text style={styles.kpiLabel}>{kpi.label}</Text>
              <Ionicons name={kpi.icon} size={18} color={kpi.color} />
            </View>
            <MoneyText
              amount={kpi.amount}
              currencySymbol={currencySymbol}
              signed={kpi.signed}
              style={{ ...typography.heading, color: kpi.color }}
            />
            <Text style={styles.kpiHint}>{kpi.hint}</Text>
          </Card>
        ))}
      </View>

      <SectionHeader
        title="Category Breakdown"
        subtitle="Grouped by parent category for the selected view"
      />
      <Card>
        {metrics.categoryBreakdown.length === 0 ? (
          <EmptyState
            title="No expenses yet"
            description="Log your first expense or income entry."
            icon="receipt-outline"
            ctaLabel="Quick Add"
            onCtaPress={() => setQuickAddOpen(true)}
          />
        ) : (
          <View style={styles.breakdownList}>
            {metrics.categoryBreakdown.map((item) => (
              <View key={item.categoryId} style={styles.breakdownItem}>
                <View style={styles.breakdownHeader}>
                  <View style={styles.breakdownTitleRow}>
                    <View style={[styles.dot, { backgroundColor: item.color }]} />
                    <Text style={styles.breakdownName}>{item.categoryName}</Text>
                  </View>
                  <Text style={styles.breakdownAmount}>
                    {fmt(item.amount)}{' '}
                    <Text style={styles.breakdownPct}>({item.percentage.toFixed(0)}%)</Text>
                  </Text>
                </View>
                <ProgressBar
                  fraction={item.percentage / 100}
                  color={item.color}
                  accessibilityLabel={`${item.categoryName} is ${item.percentage.toFixed(0)} percent of spend`}
                />
              </View>
            ))}
          </View>
        )}
      </Card>

      <SectionHeader
        title="Upcoming Renewals (Next 60 Days)"
        subtitle={
          metrics.upcomingRenewals60d.length > 0
            ? `${metrics.upcomingRenewals60d.length} item(s) · Total ${fmt(metrics.upcomingRenewalsTotal60d)}`
            : 'Nothing due soon'
        }
      />
      {metrics.upcomingRenewals60d.length === 0 ? (
        <EmptyState
          title="Clear horizon"
          description="No recurring insurance, vehicle, or subscription renewals due in the next 60 days."
          icon="calendar-outline"
        />
      ) : (
        <View style={styles.renewalsList}>
          {metrics.upcomingRenewals60d.map((renewal) => {
            const days = daysUntilDate(renewal.next_due_date);
            const urgent = days <= 30;
            const badgeLabel =
              days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? 'Due today' : `In ${days}d`;
            return (
              <Card key={renewal.id} style={styles.renewalRow}>
                <View style={styles.renewalLeft}>
                  <Text style={styles.renewalTitle}>{renewal.title}</Text>
                  <Text style={styles.renewalMeta}>
                    Due {formatShortDate(renewal.next_due_date)} · Set aside{' '}
                    {fmt(monthlyReserveForRenewal(renewal))}/mo
                  </Text>
                </View>
                <View style={styles.renewalRight}>
                  <MoneyText amount={renewal.amount} currencySymbol={currencySymbol} />
                  <Badge
                    label={badgeLabel}
                    color={urgent ? colors.warning : colors.primary}
                    backgroundColor={urgent ? colors.warningSoft : colors.primarySoft}
                  />
                </View>
              </Card>
            );
          })}
        </View>
      )}
      <QuickAddModal visible={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    sampleBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.warningSoft,
      borderColor: colors.warning,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    sampleBannerText: { ...typography.caption, color: colors.warning, fontWeight: '600', flex: 1 },
    kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
    kpiCard: { width: '47.5%', flexGrow: 1, padding: spacing.md, gap: 6 },
    kpiHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    kpiLabel: { ...typography.caption, color: colors.textSecondary, fontWeight: '600' },
    kpiHint: { ...typography.caption, color: colors.textMuted },
    breakdownList: { gap: spacing.md },
    breakdownItem: { gap: 6 },
    breakdownHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: spacing.sm,
    },
    breakdownTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 },
    dot: { width: 10, height: 10, borderRadius: 5 },
    breakdownName: { ...typography.label, color: colors.text },
    breakdownAmount: {
      ...typography.label,
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    breakdownPct: { color: colors.textMuted, fontWeight: '500' },
    renewalsList: { gap: spacing.sm },
    renewalRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
      padding: spacing.md,
    },
    renewalLeft: { flex: 1, gap: 3 },
    renewalTitle: { ...typography.bodyStrong, color: colors.text },
    renewalMeta: { ...typography.caption, color: colors.textMuted },
    renewalRight: { alignItems: 'flex-end', gap: 4 },
  });
