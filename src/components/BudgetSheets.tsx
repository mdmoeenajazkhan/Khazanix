import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';

import { Button } from './Button';
import { Chip } from './Chip';
import { AmountField } from './Fields';
import { ListRow, MoneyText, ProgressBar } from './ListRow';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';
import { EmptyState } from './UiPrimitives';
import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { CategoryBudget } from '../types/domain';
import {
  budgetProgress,
  budgetTotals,
  monthRangeOf,
  monthlyReview,
  reviewShareText,
  shiftMonth,
  type BudgetProgress,
} from '../utils/budgets';
import { filterByScope, formatCurrency, getCategoryDisplayName } from '../utils/finance';
import { tagTotals } from '../utils/ledger';
import { formatAmountInput, parseAmountInput } from '../utils/input';

/**
 * Budget management + monthly review sheets (#18). Budgets are either
 * household (Combined scope) or personal (one member's scope); the
 * manager shows the current scope's budgets so the two never mix.
 */

export function BudgetProgressRow({
  progress,
  onPress,
}: {
  progress: BudgetProgress;
  onPress?: () => void;
}) {
  const { currencySymbol, currencyCode } = useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const fmt = (v: number) => formatCurrency(v, currencySymbol, currencyCode);
  const barColor =
    progress.status === 'over'
      ? colors.expense
      : progress.status === 'fast'
        ? colors.warning
        : progress.color;
  const body = (
    <View style={styles.progressWrap}>
      <View style={styles.progressHeader}>
        <Text style={styles.progressName}>{progress.categoryName}</Text>
        <Text style={styles.progressAmount}>
          {fmt(progress.spent)} of {fmt(progress.effectiveAmount)}
        </Text>
      </View>
      <ProgressBar
        fraction={Math.min(1, progress.fraction)}
        color={barColor}
        accessibilityLabel={`${progress.categoryName}: spent ${fmt(progress.spent)} of ${fmt(progress.effectiveAmount)}. ${progress.paceLabel}.`}
      />
      <Text style={styles.progressMeta}>
        {progress.left >= 0
          ? `${fmt(progress.left)} left · ${progress.paceLabel}`
          : `${fmt(Math.abs(progress.left))} over · ${progress.paceLabel}`}
        {progress.carry > 0 ? ` · includes ${fmt(progress.carry)} carried from last month` : ''}
      </Text>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${progress.categoryName} budget. Edit.`}
      onPress={onPress}
      style={({ pressed }) => pressed && styles.pressed}
    >
      {body}
    </Pressable>
  );
}

export function BudgetManagerSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const {
    budgets,
    transactions,
    categories,
    members,
    scope,
    activeMember,
    canWriteActive,
    canChangeScoped,
    prefs,
    currencySymbol,
    currencyCode,
    createBudget,
    updateBudget,
    deleteBudget,
    restoreBudget,
    getMemberLabel,
  } = useAppData();
  const styles = useThemedStyles(createStyles);
  const toast = useToast();

  const [editing, setEditing] = useState<CategoryBudget | null>(null);
  const [adding, setAdding] = useState(false);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [rollover, setRollover] = useState(false);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  const range = useMemo(() => monthRangeOf(new Date()), []);
  const progress = useMemo(
    () => budgetProgress(budgets, transactions, categories, scope, range),
    [budgets, transactions, categories, scope, range]
  );
  const totals = useMemo(() => budgetTotals(progress), [progress]);
  const expenseCategories = useMemo(
    () => categories.filter((c) => c.kind === 'expense'),
    [categories]
  );
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const fmt = (v: number) => formatCurrency(v, currencySymbol, currencyCode);
  const scopeLabel =
    scope === 'combined' ? 'Household budgets' : `${getMemberLabel(scope)}'s budgets`;
  const memberId = scope === 'combined' ? null : scope;
  const canChange = canChangeScoped(memberId);
  const formOpen = adding || editing !== null;
  const parsedAmount = parseAmountInput(amount);
  const amountValid = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const effectiveCategoryId = categoryId ?? expenseCategories[0]?.id ?? null;

  const openAdd = () => {
    setEditing(null);
    setCategoryId(null);
    setAmount('');
    setRollover(false);
    setTouched(false);
    setAdding(true);
  };
  const openEdit = (budget: CategoryBudget) => {
    setAdding(false);
    setEditing(budget);
    setCategoryId(budget.category_id);
    setAmount(formatAmountInput(String(budget.monthly_amount)));
    setRollover(budget.rollover === 1);
    setTouched(false);
  };
  const closeForm = () => {
    setAdding(false);
    setEditing(null);
  };

  const save = async () => {
    setTouched(true);
    if (!amountValid || !effectiveCategoryId) return;
    setSaving(true);
    try {
      if (editing) {
        await updateBudget({
          id: editing.id,
          category_id: effectiveCategoryId,
          member_id: memberId,
          monthly_amount: parsedAmount,
          rollover,
          actorId: activeMember?.id ?? prefs.active_member_id,
        });
        toast.showToast({ message: 'Budget updated' });
      } else {
        await createBudget({
          category_id: effectiveCategoryId,
          member_id: memberId,
          monthly_amount: parsedAmount,
          rollover,
          created_by: activeMember?.id ?? prefs.active_member_id,
        });
        toast.showToast({ message: 'Budget added' });
      }
      closeForm();
    } catch (err) {
      toast.showToast({
        message: err instanceof Error ? err.message : 'Could not save this budget.',
      });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (budget: CategoryBudget) => {
    try {
      await deleteBudget(budget.id);
      closeForm();
      toast.showToast({
        message: 'Budget removed',
        actionLabel: 'Undo',
        onAction: () => void restoreBudget(budget.id),
      });
    } catch (err) {
      toast.showToast({
        message: err instanceof Error ? err.message : 'Could not remove this budget.',
      });
    }
  };

  return (
    <BottomSheet visible={visible} title={scopeLabel} onClose={onClose}>
      <Text style={styles.hint}>
        {scope === 'combined'
          ? 'Household budgets count shared spending only. Switch to a member above to set their personal budgets.'
          : 'Personal budgets count only this member’s spending, including their private entries.'}{' '}
        A budget on a main category includes its sub-categories.
      </Text>
      {progress.length === 0 ? (
        <EmptyState
          title="No budgets yet"
          description="Set a monthly amount for a category and Khazanix will show the pace as the month goes."
          icon="pie-chart-outline"
        />
      ) : (
        <>
          <Text style={styles.totals}>
            {fmt(totals.spent)} spent of {fmt(totals.budgeted)} budgeted ·{' '}
            {totals.left >= 0 ? `${fmt(totals.left)} left` : `${fmt(Math.abs(totals.left))} over`}
          </Text>
          {progress.map((p) => (
            <BudgetProgressRow
              key={p.budget.id}
              progress={p}
              onPress={canChange ? () => openEdit(p.budget) : undefined}
            />
          ))}
        </>
      )}

      {!canChange ? (
        <Text style={styles.hint}>
          {!canWriteActive
            ? `${activeMember?.display_name ?? 'This member'} is a viewer and cannot change budgets.`
            : `Only ${getMemberLabel(scope)} can change their personal budgets.`}
        </Text>
      ) : formOpen ? (
        <View style={styles.form}>
          <Text style={styles.label}>{editing ? 'Edit budget' : 'New budget'} — category</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {expenseCategories.map((cat) => (
              <Chip
                key={cat.id}
                label={getCategoryDisplayName(cat.id, categoryMap)}
                selected={effectiveCategoryId === cat.id}
                accessibilityLabel={`Category ${getCategoryDisplayName(cat.id, categoryMap)}`}
                onPress={() => setCategoryId(cat.id)}
              />
            ))}
          </ScrollView>
          <AmountField
            label="Monthly amount"
            value={amount}
            onChangeText={setAmount}
            currencySymbol={currencySymbol}
            error={touched && !amountValid ? 'Enter an amount above zero.' : null}
          />
          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Carry unspent amount to next month</Text>
            <Switch
              value={rollover}
              onValueChange={setRollover}
              accessibilityLabel="Carry unspent amount to next month"
            />
          </View>
          <Button
            label={editing ? 'Save changes' : 'Add budget'}
            onPress={save}
            loading={saving}
            accessibilityLabel={editing ? 'Save budget changes' : 'Add budget'}
          />
          <Button label="Cancel" variant="ghost" onPress={closeForm} />
          {editing ? (
            <Button
              label="Remove budget"
              variant="danger"
              onPress={() => void remove(editing)}
              accessibilityLabel="Remove this budget"
            />
          ) : null}
        </View>
      ) : (
        <Button label="Add a budget" onPress={openAdd} accessibilityLabel="Add a budget" />
      )}
      {members.length > 1 && scope === 'combined' ? (
        <Text style={styles.hint}>
          Tip: personal budgets live in each member’s own view — use the view switcher on Home.
        </Text>
      ) : null}
    </BottomSheet>
  );
}

export function MonthlyReviewSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const {
    transactions,
    renewals,
    budgets,
    categories,
    scope,
    currencySymbol,
    currencyCode,
    getMemberLabel,
  } = useAppData();
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const [monthOffset, setMonthOffset] = useState(0);
  const [includeAmounts, setIncludeAmounts] = useState(true);

  const range = useMemo(
    () => shiftMonth(monthRangeOf(new Date()), monthOffset),
    [monthOffset]
  );
  const review = useMemo(
    () => monthlyReview(transactions, renewals, budgets, categories, scope, range),
    [transactions, renewals, budgets, categories, scope, range]
  );
  const fmt = (v: number) => formatCurrency(v, currencySymbol, currencyCode);
  const scopeLabel = scope === 'combined' ? 'Combined household' : getMemberLabel(scope);

  const share = async () => {
    const text = reviewShareText(review, {
      includeAmounts,
      currencySymbol,
      currencyCode,
      scopeLabel,
    });
    try {
      await Share.share({ message: text });
    } catch {
      toast.showToast({ message: 'Sharing is not available here.' });
    }
  };

  return (
    <BottomSheet
      visible={visible}
      title={`Monthly review · ${range.label}`}
      onClose={onClose}
      footer={
        <Button label="Share review" onPress={share} accessibilityLabel="Share monthly review" />
      }
    >
      <View style={styles.chipRow}>
        <Chip
          label="Last month"
          selected={monthOffset === -1}
          accessibilityLabel="Show last month review"
          onPress={() => setMonthOffset(-1)}
        />
        <Chip
          label="This month"
          selected={monthOffset === 0}
          accessibilityLabel="Show this month review"
          onPress={() => setMonthOffset(0)}
        />
      </View>
      <Text style={styles.hint}>{scopeLabel} view. Private entries of other members are never included.</Text>
      {review.isEmpty ? (
        <EmptyState
          title="Nothing logged this month"
          description="Income and spends you log will build this review automatically."
          icon="calendar-outline"
        />
      ) : (
        <>
          <View style={styles.reviewTotals}>
            <View style={styles.reviewStat}>
              <Text style={styles.statLabel}>Income</Text>
              <MoneyText amount={review.income} currencySymbol={currencySymbol} signed />
              <Text style={styles.statMeta}>last month {fmt(review.previousIncome)}</Text>
            </View>
            <View style={styles.reviewStat}>
              <Text style={styles.statLabel}>Spent</Text>
              <MoneyText amount={-review.spent} currencySymbol={currencySymbol} signed />
              <Text style={styles.statMeta}>last month {fmt(review.previousSpent)}</Text>
            </View>
            <View style={styles.reviewStat}>
              <Text style={styles.statLabel}>Net</Text>
              <MoneyText amount={review.net} currencySymbol={currencySymbol} signed />
              <Text style={styles.statMeta}>last month {fmt(review.previousNet)}</Text>
            </View>
          </View>

          {review.movers.length > 0 ? (
            <>
              <Text style={styles.label}>Biggest changes vs last month</Text>
              {review.movers.map((mover) => (
                <ListRow
                  key={mover.categoryName}
                  title={mover.categoryName}
                  subtitle={`${fmt(mover.lastMonth)} → ${fmt(mover.thisMonth)}`}
                  trailing={
                    <MoneyText
                      amount={mover.delta}
                      currencySymbol={currencySymbol}
                      signed
                      tone={mover.delta > 0 ? 'expense' : 'default'}
                    />
                  }
                />
              ))}
            </>
          ) : null}

          {review.budgetHits.length + review.budgetMisses.length > 0 ? (
            <>
              <Text style={styles.label}>Budgets</Text>
              {[...review.budgetMisses, ...review.budgetHits].map((p) => (
                <BudgetProgressRow key={p.budget.id} progress={p} />
              ))}
            </>
          ) : (
            <Text style={styles.hint}>No budgets in this view yet — add one from Home → Budgets.</Text>
          )}

          {review.renewalsPaid.length > 0 ? (
            <Text style={styles.hint}>
              Renewals paid: {review.renewalsPaid.map((r) => `${r.title} (${fmt(r.amount)})`).join(', ')}.
            </Text>
          ) : null}
          {review.renewalsUpcoming.length > 0 ? (
            <Text style={styles.hint}>
              Coming up in the next 30 days:{' '}
              {review.renewalsUpcoming.map((r) => `${r.title} (${fmt(r.amount)})`).join(', ')}.
            </Text>
          ) : null}
          {tagTotals(filterByScope(transactions, scope).filter((x) => x.occurred_at >= range.start && x.occurred_at <= range.end)).slice(0, 3).map((x) => (
            <Text key={x.tag} style={styles.hint}>#{x.tag}: {fmt(x.amount)} across {x.count} {x.count === 1 ? 'entry' : 'entries'}.</Text>
          ))}
          {review.topTrip ? (
            <Text style={styles.hint}>
              Biggest trip/event: {review.topTrip.tag} ({fmt(review.topTrip.amount)}).
            </Text>
          ) : null}
        </>
      )}
      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>Include amounts when sharing</Text>
        <Switch
          value={includeAmounts}
          onValueChange={setIncludeAmounts}
          accessibilityLabel="Include amounts when sharing the review"
        />
      </View>
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    pressed: { opacity: 0.7 },
    hint: { ...typography.caption, color: colors.textMuted },
    label: { ...typography.label, color: colors.textSecondary },
    totals: { ...typography.bodyStrong, color: colors.text },
    chipRow: { flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.xs },
    form: { gap: spacing.md },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 44,
      gap: spacing.md,
    },
    switchLabel: { ...typography.body, color: colors.text, flex: 1 },
    progressWrap: { gap: 6, paddingVertical: spacing.xs, minHeight: 44, justifyContent: 'center' },
    progressHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    progressName: { ...typography.label, color: colors.text, flex: 1 },
    progressAmount: { ...typography.label, color: colors.text, fontVariant: ['tabular-nums'] },
    progressMeta: { ...typography.caption, color: colors.textMuted },
    reviewTotals: { flexDirection: 'row', gap: spacing.lg, flexWrap: 'wrap' },
    reviewStat: { gap: 2, minWidth: 96 },
    statLabel: { ...typography.caption, color: colors.textMuted, fontWeight: '600' },
    statMeta: { ...typography.caption, color: colors.textMuted },
  });
