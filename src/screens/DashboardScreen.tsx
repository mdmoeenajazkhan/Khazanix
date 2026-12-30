import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BudgetManagerSheet, BudgetProgressRow, MonthlyReviewSheet } from '../components/BudgetSheets';
import { FySummarySheet, GoalProgressRow, GoalsSheet, NetWorthSheet } from '../components/GoalSheets';
import { RecurringSheet } from '../components/RecurringSheet';
import { dueTemplates } from '../utils/ledger';
import { Button } from '../components/Button';
import { CashFlowBars, DonutChart } from '../components/Charts';
import { RenewalDetailSheet, TransactionDetailSheet } from '../components/DetailSheets';
import { DateField } from '../components/Fields';
import { SettingsAvatarButton } from '../components/HeaderActions';
import { Avatar, ListRow, MoneyText, ProgressBar, RowChevron, Skeleton } from '../components/ListRow';
import { AppHeader, Screen } from '../components/Screen';
import { ScopeToggle } from '../components/ScopeToggle';
import { WorkspaceSwitcher } from '../components/WorkspaceSwitcher';
import { Badge, Card, EmptyState, SectionHeader } from '../components/UiPrimitives';
import { radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { RecurringRenewal, Transaction } from '../types/domain';
import {
  computeAccountBalances,
  computeDashboardMetrics,
  computeHomeInsight,
  daysUntilDate,
  dueNextRenewals,
  formatCurrency,
  formatShortDate,
  getCategoryDisplayName,
  monthlyCashFlowSeries,
  monthlyReserveForRenewal,
  periodRange,
  recentTransactions,
  todayIsoDate,
  type PeriodKey,
} from '../utils/finance';
import { dateInputError } from '../utils/input';
import { budgetProgress, budgetTotals, monthRangeOf, scopeMonthlyReserve } from '../utils/budgets';
import { reserveHealth } from '../utils/reminders';
import { computeNetWorth, goalProgressList, goalsMonthlyNeeded } from '../utils/goals';
import { Chip } from '../components/Chip';

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'this_fy', label: 'This FY' },
  { key: 'custom', label: 'Custom' },
];

export interface HomeScreenProps {
  onOpenSettings: () => void;
  onQuickAdd: () => void;
  onOpenLedgerCategory: (categoryId: string, categoryName: string) => void;
}

/**
 * Home (UI-2, DESIGN.md §5.3): answers left / where / due for the selected
 * period. Centre-+ navigation lives in App.tsx.
 */
export function DashboardScreen({ onOpenSettings, onQuickAdd, onOpenLedgerCategory }: HomeScreenProps) {
  const {
    loading,
    household,
    accounts,
    transactions,
    renewals,
    budgets,
    templates,
    goals,
    contributions,
    wealthItems,
    categories,
    scope,
    currencySymbol,
    currencyCode,
    hasSampleData,
    clearSampleData,
    can,
    getMemberLabel, getMemberColor,
  } = useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [periodKey, setPeriodKey] = useState<PeriodKey>('this_month');
  const [customStart, setCustomStart] = useState(() => periodRange('this_month').start);
  const [customEnd, setCustomEnd] = useState(() => todayIsoDate());
  const [customTouched, setCustomTouched] = useState(false);
  const [selectedRenewal, setSelectedRenewal] = useState<RecurringRenewal | null>(null);
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [budgetsOpen, setBudgetsOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [recurringOpen, setRecurringOpen] = useState(false);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [netWorthOpen, setNetWorthOpen] = useState(false);
  const [fyOpen, setFyOpen] = useState(false);
  const dueDrafts = dueTemplates(templates, scope, todayIsoDate());

  const customValid = !dateInputError(customStart) && !dateInputError(customEnd);
  const range = useMemo(
    () =>
      periodKey === 'custom' && customValid
        ? periodRange('custom', new Date(), { start: customStart, end: customEnd })
        : periodRange(periodKey === 'custom' ? 'this_month' : periodKey),
    [periodKey, customStart, customEnd, customValid]
  );

  const metrics = useMemo(
    () => computeDashboardMetrics(transactions, renewals, categories, scope, new Date(), range),
    [transactions, renewals, categories, scope, range]
  );
  const balances = useMemo(
    () => computeAccountBalances(accounts, transactions, scope),
    [accounts, transactions, scope]
  );
  const balancesSubtitle =
    scope === 'combined'
      ? 'Shared entries only — private entries stay in each member’s own view'
      : 'From entries in this view, including private ones';
  const insight = useMemo(
    () => computeHomeInsight(transactions, categories, scope, range),
    [transactions, categories, scope, range]
  );
  const cashFlow = useMemo(
    () => monthlyCashFlowSeries(transactions, scope, 6),
    [transactions, scope]
  );
  const dueNext = useMemo(() => dueNextRenewals(renewals, scope, 60), [renewals, scope]);
  const health = useMemo(() => reserveHealth(dueNext), [dueNext]);
  const recent = useMemo(() => recentTransactions(transactions, scope, 5), [transactions, scope]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const fmt = (value: number) => formatCurrency(value, currencySymbol, currencyCode);
  const periodNoun =
    periodKey === 'this_month'
      ? 'this month'
      : periodKey === 'last_month'
        ? 'last month'
        : periodKey === 'this_fy'
          ? 'this financial year'
          : 'in this period';
  const topCategories = metrics.categoryBreakdown.slice(0, 5);
  const budgetRange = useMemo(() => monthRangeOf(new Date()), []);
  const budgetRows = useMemo(
    () => budgetProgress(budgets, transactions, categories, scope, budgetRange),
    [budgets, transactions, categories, scope, budgetRange]
  );
  const budgetSummary = useMemo(() => budgetTotals(budgetRows), [budgetRows]);
  const reserveMonthly = useMemo(
    () => scopeMonthlyReserve(renewals, scope),
    [renewals, scope]
  );
  const goalRows = useMemo(
    () => goalProgressList(goals, contributions, scope),
    [goals, contributions, scope]
  );
  const goalsMonthly = useMemo(() => goalsMonthlyNeeded(goalRows), [goalRows]);
  const netWorth = useMemo(
    () => computeNetWorth(accounts, transactions, wealthItems, scope),
    [accounts, transactions, wealthItems, scope]
  );

  if (loading) {
    return (
      <Screen>
        <AppHeader title={household?.name ?? 'Khazanix'} subtitle="Loading…" />
        <Skeleton height={140} label="Loading home summary" />
        <Skeleton height={96} label="Loading account balances" />
        <Skeleton height={180} label="Loading spend breakdown" />
      </Screen>
    );
  }

  return (
    <Screen>
      <AppHeader
        title={household?.name ?? 'Family Finance'}
        subtitle={household && household.workspace_type !== 'household' ? `${household.workspace_type === 'company' ? 'Company' : 'Group'} workspace · stored on this device` : 'Stored on this device'}
        right={<SettingsAvatarButton onPress={onOpenSettings} />}
      />
      <WorkspaceSwitcher />
      <ScopeToggle />
      {hasSampleData ? (
        <View style={styles.sampleBanner}>
          <Ionicons name="sparkles-outline" size={16} color={colors.warning} />
          <Text style={styles.sampleBannerText}>Showing sample data.</Text>
          {can('manage_sample_data') ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Remove sample data"
            onPress={() => void clearSampleData()}
            style={({ pressed }) => [styles.sampleClear, pressed && styles.pressed]}
          >
            <Text style={styles.sampleClearText}>Remove</Text>
          </Pressable>
          ) : null}
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.periodRow}
      >
        {PERIODS.map((period) => (
          <Chip
            key={period.key}
            label={period.label}
            selected={periodKey === period.key}
            accessibilityLabel={`Show ${period.label.toLowerCase()}`}
            onPress={() => setPeriodKey(period.key)}
          />
        ))}
      </ScrollView>
      {periodKey === 'custom' ? (
        <Card style={styles.customCard}>
          <DateField
            label="From"
            value={customStart}
            onChangeText={(value) => {
              setCustomStart(value);
              setCustomTouched(true);
            }}
            showError={customTouched}
          />
          <DateField
            label="To"
            value={customEnd}
            onChangeText={(value) => {
              setCustomEnd(value);
              setCustomTouched(true);
            }}
            showError={customTouched}
          />
          {!customValid ? (
            <Text style={styles.customHint}>
              Enter real dates to apply the custom period. Showing this month meanwhile.
            </Text>
          ) : null}
        </Card>
      ) : null}

      <Card style={styles.heroCard}>
        <Text style={styles.heroLabel}>Net {periodNoun} · {range.label}</Text>
        <MoneyText
          amount={metrics.netCashFlow}
          currencySymbol={currencySymbol}
          signed
          style={{ ...typography.display, color: metrics.netCashFlow >= 0 ? colors.text : colors.expense }}
        />
        <View style={styles.heroRow}>
          <View style={styles.heroStat}>
            <Text style={styles.heroStatLabel}>Income</Text>
            <MoneyText amount={metrics.totalIncome} currencySymbol={currencySymbol} signed />
          </View>
          <View style={styles.heroStat}>
            <Text style={styles.heroStatLabel}>Spent</Text>
            <MoneyText amount={-metrics.totalExpenses} currencySymbol={currencySymbol} signed />
          </View>
          <View style={styles.heroStat}>
            <Text style={styles.heroStatLabel}>Set aside</Text>
            <Text style={styles.reserveValue}>{fmt(metrics.monthlyReserveNeeded)}/mo</Text>
          </View>
        </View>
        <Text style={styles.heroHint}>Set aside each month for annual bills and renewals.</Text>
        {insight.topCategory ? (
          <Text style={styles.insight}>
            {insight.topCategory.name} is {insight.topCategory.percentage.toFixed(0)}% of spend{' '}
            {periodNoun}
            {insight.topTrip
              ? ` — ${insight.topTrip.tag} ${fmt(insight.topTrip.amount)}`
              : ''}
            .
          </Text>
        ) : (
          <Text style={styles.insight}>No spend logged {periodNoun} yet.</Text>
        )}
      </Card>

      {dueDrafts.length > 0 ? (
        <Card style={styles.budgetCard}>
          <Text style={styles.rowTitle}>{dueDrafts.length} recurring {dueDrafts.length === 1 ? 'entry' : 'entries'} due to confirm</Text>
          <Text style={styles.rowMeta}>{dueDrafts.map((x) => x.title).join(', ')} — nothing is added until you confirm.</Text>
          <Button label="Review recurring entries" variant="secondary" onPress={() => setRecurringOpen(true)} />
        </Card>
      ) : null}
      <SectionHeader
        title="Budgets"
        subtitle={`${budgetRange.label} · ${scope === 'combined' ? 'household, shared spending' : 'personal spending in this view'}`}
      />
      <Card style={styles.budgetCard}>
        {budgetRows.length === 0 ? (
          <EmptyState
            title="No budgets yet"
            description="Set a monthly amount for a category and see the pace as the month goes."
            icon="pie-chart-outline"
            ctaLabel="Set a budget"
            onCtaPress={() => setBudgetsOpen(true)}
          />
        ) : (
          <>
            <Text style={styles.rowTitle}>
              {fmt(budgetSummary.spent)} of {fmt(budgetSummary.budgeted)} budgeted
              {budgetSummary.left >= 0
                ? ` · ${fmt(budgetSummary.left)} left`
                : ` · ${fmt(Math.abs(budgetSummary.left))} over`}
            </Text>
            {budgetRows.slice(0, 3).map((row) => (
              <BudgetProgressRow key={row.budget.id} progress={row} onPress={() => setBudgetsOpen(true)} />
            ))}
            {budgetRows.length > 3 ? (
              <Text style={styles.rowMeta}>+{budgetRows.length - 3} more in Manage budgets</Text>
            ) : null}
          </>
        )}
        <Text style={styles.rowMeta}>
          Monthly picture: {fmt(budgetSummary.budgeted)} budgeted
          {reserveMonthly > 0 ? ` + ${fmt(reserveMonthly)}/mo set aside for renewals` : ''}
          {goalsMonthly > 0 ? ` + ${fmt(goalsMonthly)}/mo towards goals` : ''}.
        </Text>
        <View style={styles.budgetActions}>
          <Button
            label="Manage budgets"
            variant="secondary"
            onPress={() => setBudgetsOpen(true)}
            accessibilityLabel="Manage budgets"
          />
          <Button
            label="Monthly review"
            variant="secondary"
            onPress={() => setReviewOpen(true)}
            accessibilityLabel="Open monthly household review"
          />
        </View>
      </Card>

      <SectionHeader
        title="Goals & net worth"
        subtitle={scope === 'combined' ? 'Household goals and shared picture' : 'Personal goals and picture in this view'}
      />
      <Card style={styles.budgetCard}>
        {goalRows.filter((r) => r.goal.status === 'active').length === 0 ? (
          <EmptyState
            title="No goals yet"
            description="Set a target — emergency fund, a trip, school fees — and see the monthly amount needed."
            icon="flag-outline"
            ctaLabel="Set a goal"
            onCtaPress={() => setGoalsOpen(true)}
          />
        ) : (
          goalRows.filter((r) => r.goal.status === 'active').slice(0, 3).map((row) => (
            <GoalProgressRow key={row.goal.id} progress={row} onPress={() => setGoalsOpen(true)} />
          ))
        )}
        <Text style={styles.rowMeta}>
          Net worth in this view: {fmt(netWorth.netWorth)} (own {fmt(netWorth.assets)} − owe {fmt(netWorth.liabilities)}).
          Manual values are labelled with when you last checked them.
        </Text>
        <View style={styles.budgetActions}>
          <Button label="Goals" variant="secondary" onPress={() => setGoalsOpen(true)}
            accessibilityLabel="Manage goals" />
          <Button label="Net worth" variant="secondary" onPress={() => setNetWorthOpen(true)}
            accessibilityLabel="Open net worth" />
          <Button label="FY summary" variant="secondary" onPress={() => setFyOpen(true)}
            accessibilityLabel="Open financial year summary" />
        </View>
      </Card>

      <SectionHeader title="Accounts" subtitle={balancesSubtitle} />
      {balances.length === 0 ? (
        <EmptyState
          title="No accounts yet"
          description="Add your bank, card, UPI or cash accounts from Settings."
          icon="wallet-outline"
          ctaLabel="Open Settings"
          onCtaPress={onOpenSettings}
        />
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.accountRow}
        >
          {balances.map(({ account, balance, isCreditCard, amountOwed }) => (
            <Card key={account.id} style={styles.accountCard}>
              <Text style={styles.accountName} numberOfLines={1}>
                {account.name}
              </Text>
              {isCreditCard ? (
                <>
                  <MoneyText
                    amount={amountOwed}
                    currencySymbol={currencySymbol}
                    tone={amountOwed > 0 ? 'expense' : 'default'}
                    style={typography.heading}
                  />
                  <Text style={styles.accountMeta}>
                    {amountOwed > 0 ? 'Amount owed on card' : 'Nothing owed on card'}
                  </Text>
                </>
              ) : (
                <>
                  <MoneyText
                    amount={balance}
                    currencySymbol={currencySymbol}
                    tone={balance < 0 ? 'expense' : 'default'}
                    style={typography.heading}
                  />
                  <Text style={styles.accountMeta}>Balance</Text>
                </>
              )}
            </Card>
          ))}
        </ScrollView>
      )}

      <SectionHeader
        title="Where it went"
        subtitle={`Spend by category · ${range.label}. Tap a category to see it in Ledger.`}
      />
      <Card>
        {topCategories.length === 0 ? (
          <EmptyState
            title="No expenses in this period"
            description="Log a spend with the + button and it will show up here."
            icon="receipt-outline"
            ctaLabel="Add entry"
            onCtaPress={onQuickAdd}
          />
        ) : (
          <View style={styles.breakdownWrap}>
            <DonutChart
              slices={topCategories.map((item) => ({
                label: item.categoryName,
                amount: item.amount,
                color: item.color,
              }))}
              centreLabel={`Spent ${periodNoun}`}
              centreAmount={metrics.totalExpenses}
              currencySymbol={currencySymbol}
            />
            <View style={styles.breakdownList}>
              {topCategories.map((item) => (
                <Pressable
                  key={item.categoryId}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.categoryName}, ${fmt(item.amount)}, ${item.percentage.toFixed(0)} percent of spend. Open in Ledger.`}
                  onPress={() => onOpenLedgerCategory(item.categoryId, item.categoryName)}
                  style={({ pressed }) => [styles.breakdownItem, pressed && styles.pressed]}
                >
                  <View style={styles.breakdownHeader}>
                    <View style={styles.breakdownTitleRow}>
                      <View style={[styles.dot, { backgroundColor: item.color }]} />
                      <Text style={styles.breakdownName}>{item.categoryName}</Text>
                    </View>
                    <Text style={styles.breakdownAmount}>
                      {fmt(item.amount)}{' '}
                      <Text style={styles.breakdownPct}>({item.percentage.toFixed(0)}%)</Text>
                    </Text>
                    <RowChevron />
                  </View>
                  <ProgressBar
                    fraction={item.percentage / 100}
                    color={item.color}
                    accessibilityLabel={`${item.categoryName} is ${item.percentage.toFixed(0)} percent of spend`}
                  />
                </Pressable>
              ))}
            </View>
          </View>
        )}
      </Card>

      <SectionHeader title="Cash flow" subtitle="Income vs spent, month by month" />
      <Card>
        <CashFlowBars series={cashFlow} currencySymbol={currencySymbol} />
      </Card>

      <SectionHeader
        title="Due next"
        subtitle={
          dueNext.length > 0
            ? `${dueNext.length} renewal${dueNext.length === 1 ? '' : 's'} due in the next 60 days`
            : 'Nothing due in the next 60 days'
        }
      />
      {health.behindCount > 0 ? (
        <Card>
          <Text style={styles.rowTitle}>Set aside {fmt(health.behindTotal)} more</Text>
          <Text style={styles.rowMeta}>
            {health.behindCount} renewal{health.behindCount === 1 ? ' is' : 's are'} due within
            30 days with more than a month&apos;s set-aside still to find.
          </Text>
        </Card>
      ) : null}
      {dueNext.length === 0 ? (
        <EmptyState
          title="Clear horizon"
          description="No insurance, vehicle, or subscription renewals due soon."
          icon="calendar-outline"
        />
      ) : (
        <View style={styles.listGap}>
          {dueNext.map((renewal) => {
            const days = daysUntilDate(renewal.next_due_date);
            const badgeLabel =
              days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? 'Due today' : `In ${days}d`;
            return (
              <Pressable
                key={renewal.id}
                accessibilityRole="button"
                accessibilityLabel={`${renewal.title}, ${fmt(renewal.amount)}, due ${formatShortDate(renewal.next_due_date)}. Open details.`}
                onPress={() => setSelectedRenewal(renewal)}
                style={({ pressed }) => pressed && styles.pressed}
              >
                <Card style={styles.renewalRow}>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>{renewal.title}</Text>
                    <Text style={styles.rowMeta}>
                      Due {formatShortDate(renewal.next_due_date)} · Set aside{' '}
                      {fmt(monthlyReserveForRenewal(renewal))}/mo
                    </Text>
                  </View>
                  <View style={styles.rowRight}>
                    <MoneyText amount={renewal.amount} currencySymbol={currencySymbol} />
                    <Badge
                      label={badgeLabel}
                      color={days < 0 ? colors.danger : days <= 30 ? colors.warning : colors.primary}
                      backgroundColor={
                        days < 0
                          ? colors.expenseSoft
                          : days <= 30
                            ? colors.warningSoft
                            : colors.primarySoft
                      }
                    />
                  </View>
                  <RowChevron />
                </Card>
              </Pressable>
            );
          })}
        </View>
      )}

      <SectionHeader title="Recent activity" subtitle="Latest entries in this view" />
      {recent.length === 0 ? (
        <EmptyState
          title="Nothing logged yet"
          description="Your latest income and spends will appear here."
          icon="list-outline"
          ctaLabel="Add entry"
          onCtaPress={onQuickAdd}
        />
      ) : (
        <Card style={styles.recentCard}>
          {recent.map((tx) => (
            <ListRow
              key={tx.id}
              title={tx.title}
              subtitle={`${getCategoryDisplayName(tx.category_id, categoryMap)} · ${formatShortDate(tx.occurred_at)}`}
              leading={
                <Avatar name={getMemberLabel(tx.created_by)} color={getMemberColor(tx.created_by)} size={32} />
              }
              trailing={
                <View style={styles.recentTrailing}>
                  <MoneyText
                    amount={tx.type === 'income' ? tx.amount : -tx.amount}
                    currencySymbol={currencySymbol}
                    signed
                  />
                  <RowChevron />
                </View>
              }
              accessibilityLabel={`${tx.title}, ${tx.type} ${fmt(tx.amount)}. Open details.`}
              onPress={() => setSelectedTx(tx)}
            />
          ))}
        </Card>
      )}

      <BudgetManagerSheet visible={budgetsOpen} onClose={() => setBudgetsOpen(false)} />
      <MonthlyReviewSheet visible={reviewOpen} onClose={() => setReviewOpen(false)} />
      <RecurringSheet visible={recurringOpen} onClose={() => setRecurringOpen(false)} />
      <GoalsSheet visible={goalsOpen} onClose={() => setGoalsOpen(false)} />
      <NetWorthSheet visible={netWorthOpen} onClose={() => setNetWorthOpen(false)} />
      <FySummarySheet visible={fyOpen} onClose={() => setFyOpen(false)} />
      <RenewalDetailSheet renewal={selectedRenewal} onClose={() => setSelectedRenewal(null)} />
      <TransactionDetailSheet transaction={selectedTx} onClose={() => setSelectedTx(null)} />
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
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
    sampleClear: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm },
    sampleClearText: { ...typography.caption, color: colors.warning, fontWeight: '700' },
    pressed: { opacity: 0.7 },
    periodRow: { gap: spacing.sm, paddingVertical: spacing.xs },
    customCard: { gap: spacing.md },
    customHint: { ...typography.caption, color: colors.warning, fontWeight: '600' },
    heroCard: { gap: spacing.sm },
    heroLabel: { ...typography.label, color: colors.textSecondary },
    heroRow: { flexDirection: 'row', gap: spacing.lg, flexWrap: 'wrap', marginTop: spacing.xs },
    heroStat: { gap: 2, minWidth: 92 },
    heroStatLabel: { ...typography.caption, color: colors.textMuted, fontWeight: '600' },
    reserveValue: {
      ...typography.bodyStrong,
      color: colors.reserve,
      fontVariant: ['tabular-nums'],
    },
    heroHint: { ...typography.caption, color: colors.textMuted },
    insight: { ...typography.body, color: colors.textSecondary },
    accountRow: { gap: spacing.md, paddingVertical: spacing.xs },
    accountCard: { width: 168, gap: 4, padding: spacing.md },
    accountName: { ...typography.label, color: colors.textSecondary },
    accountMeta: { ...typography.caption, color: colors.textMuted },
    breakdownWrap: { gap: spacing.lg },
    breakdownList: { gap: spacing.sm },
    breakdownItem: { gap: 6, minHeight: 44, justifyContent: 'center' },
    breakdownHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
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
    listGap: { gap: spacing.sm },
    renewalRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      minHeight: 44,
    },
    rowTitle: { ...typography.bodyStrong, color: colors.text },
    rowMeta: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
    rowRight: { alignItems: 'flex-end', gap: 4 },
    budgetCard: { gap: spacing.sm },
    budgetActions: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
    recentCard: { paddingVertical: spacing.xs },
    recentTrailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  });
