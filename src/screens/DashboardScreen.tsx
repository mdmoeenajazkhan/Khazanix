import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { QuickAddModal } from '../components/QuickAddModal';
import { ScopeToggle } from '../components/ScopeToggle';
import { Badge, Card, EmptyState, SectionHeader } from '../components/UiPrimitives';
import { theme } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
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

  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const metrics = useMemo(
    () => computeDashboardMetrics(transactions, renewals, categories, scope),
    [transactions, renewals, categories, scope]
  );

  const fmt = (value: number, signed = false) =>
    formatCurrency(value, currencySymbol, currencyCode, { signed });

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.topRow}>
          <View style={styles.titleBlock}>
            <Text style={styles.eyebrow}>Khazanix · Local-First</Text>
            <Text style={styles.heading}>{household?.name ?? 'Family Finance'}</Text>
          </View>
          <Pressable
            onPress={() => setQuickAddOpen(true)}
            style={styles.addButton}
            accessibilityLabel="Quick add transaction"
          >
            <Ionicons name="add" size={18} color={theme.colors.background} />
            <Text style={styles.addButtonText}>Quick Add</Text>
          </Pressable>
        </View>

        <ScopeToggle />

        {hasSampleData ? (
          <View style={styles.sampleBanner}>
            <Ionicons name="sparkles-outline" size={16} color={theme.colors.warning} />
            <Text style={styles.sampleBannerText}>
              Showing sample data. Clear anytime in Settings.
            </Text>
          </View>
        ) : null}

        {/* 2x2 Summary KPI Grid */}
        <View style={styles.kpiGrid}>
          <Card style={styles.kpiCard}>
            <View style={styles.kpiHeader}>
              <Text style={styles.kpiLabel}>Income</Text>
              <Ionicons name="arrow-down-circle-outline" size={18} color={theme.colors.income} />
            </View>
            <Text style={[styles.kpiValue, { color: theme.colors.income }]}>
              {fmt(metrics.totalIncome)}
            </Text>
            <Text style={styles.kpiHint}>
              {scope === 'combined' ? 'Household inflow' : `${getMemberLabel(scope)} inflow`}
            </Text>
          </Card>

          <Card style={styles.kpiCard}>
            <View style={styles.kpiHeader}>
              <Text style={styles.kpiLabel}>Expenses</Text>
              <Ionicons name="arrow-up-circle-outline" size={18} color={theme.colors.expense} />
            </View>
            <Text style={[styles.kpiValue, { color: theme.colors.expense }]}>
              {fmt(metrics.totalExpenses)}
            </Text>
            <Text style={styles.kpiHint}>Logged active spends</Text>
          </Card>

          <Card style={styles.kpiCard}>
            <View style={styles.kpiHeader}>
              <Text style={styles.kpiLabel}>Net Cash Flow</Text>
              <Ionicons name="wallet-outline" size={18} color={theme.colors.primary} />
            </View>
            <Text
              style={[
                styles.kpiValue,
                {
                  color: metrics.netCashFlow >= 0 ? theme.colors.primary : theme.colors.expense,
                },
              ]}
            >
              {fmt(metrics.netCashFlow, true)}
            </Text>
            <Text style={styles.kpiHint}>
              {metrics.netCashFlow >= 0 ? 'Positive surplus' : 'Over income'}
            </Text>
          </Card>

          <Card style={styles.kpiCard}>
            <View style={styles.kpiHeader}>
              <Text style={styles.kpiLabel}>Monthly Reserve</Text>
              <Ionicons name="shield-checkmark-outline" size={18} color={theme.colors.purple} />
            </View>
            <Text style={[styles.kpiValue, { color: theme.colors.purple }]}>
              {fmt(metrics.monthlyReserveNeeded)}
            </Text>
            <Text style={styles.kpiHint}>Sinking fund / month</Text>
          </Card>
        </View>

        {/* Category Breakdown */}
        <SectionHeader
          title="Category Breakdown"
          subtitle="Grouped by parent category for the selected view"
        />
        <Card>
          {metrics.categoryBreakdown.length === 0 ? (
            <EmptyState
              title="No expenses yet"
              description="Tap + Quick Add to log your first expense or income entry."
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
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        {
                          width: `${Math.max(4, Math.min(100, item.percentage))}%`,
                          backgroundColor: item.color,
                        },
                      ]}
                    />
                  </View>
                </View>
              ))}
            </View>
          )}
        </Card>

        {/* Upcoming 30-60 Day Renewals */}
        <View style={styles.sectionSpacer} />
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
                      Due {formatShortDate(renewal.next_due_date)} · Reserve{' '}
                      {fmt(monthlyReserveForRenewal(renewal))}/mo
                    </Text>
                  </View>
                  <View style={styles.renewalRight}>
                    <Text style={styles.renewalAmount}>{fmt(renewal.amount)}</Text>
                    <Badge
                      label={badgeLabel}
                      color={urgent ? theme.colors.warning : theme.colors.primary}
                      backgroundColor={urgent ? theme.colors.warningSoft : theme.colors.primarySoft}
                    />
                  </View>
                </Card>
              );
            })}
          </View>
        )}
      </ScrollView>

      <QuickAddModal visible={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  container: {
    padding: theme.spacing.lg,
    paddingBottom: 40,
    gap: theme.spacing.md,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  titleBlock: {
    flex: 1,
  },
  eyebrow: {
    color: theme.colors.primary,
    fontSize: theme.fontSize.xs,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  heading: {
    color: theme.colors.text,
    fontSize: theme.fontSize.xl,
    fontWeight: '800',
    marginTop: 2,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 9,
    borderRadius: theme.radius.pill,
  },
  addButtonText: {
    color: theme.colors.background,
    fontSize: theme.fontSize.sm,
    fontWeight: '700',
  },
  sampleBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.warningSoft,
    borderColor: 'rgba(251, 191, 36, 0.3)',
    borderWidth: 1,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  sampleBannerText: {
    color: theme.colors.warning,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
    flex: 1,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  kpiCard: {
    width: '47.5%',
    flexGrow: 1,
    padding: theme.spacing.md,
    gap: 6,
  },
  kpiHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  kpiLabel: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: theme.fontSize.lg,
    fontWeight: '800',
  },
  kpiHint: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
  },
  breakdownList: {
    gap: theme.spacing.md,
  },
  breakdownItem: {
    gap: 6,
  },
  breakdownHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  breakdownTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flex: 1,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  breakdownName: {
    color: theme.colors.text,
    fontSize: theme.fontSize.sm,
    fontWeight: '600',
  },
  breakdownAmount: {
    color: theme.colors.text,
    fontSize: theme.fontSize.sm,
    fontWeight: '700',
  },
  breakdownPct: {
    color: theme.colors.textMuted,
    fontWeight: '500',
  },
  barTrack: {
    height: 7,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.pill,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: theme.radius.pill,
  },
  sectionSpacer: {
    height: 4,
  },
  renewalsList: {
    gap: theme.spacing.sm,
  },
  renewalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    padding: theme.spacing.md,
  },
  renewalLeft: {
    flex: 1,
    gap: 3,
  },
  renewalTitle: {
    color: theme.colors.text,
    fontSize: theme.fontSize.md,
    fontWeight: '700',
  },
  renewalMeta: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
  },
  renewalRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  renewalAmount: {
    color: theme.colors.text,
    fontSize: theme.fontSize.md,
    fontWeight: '700',
  },
});
