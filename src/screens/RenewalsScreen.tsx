import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { Button, IconButton } from '../components/Button';
import { Chip } from '../components/Chip';
import { AmountField, DateField, TextField } from '../components/Fields';
import { MoneyText } from '../components/ListRow';
import { SettingsAvatarButton } from '../components/HeaderActions';
import { AppHeader, BottomSheet, Screen } from '../components/Screen';
import { ScopeToggle } from '../components/ScopeToggle';
import { useToast } from '../components/Toast';
import { Badge, Card, EmptyState } from '../components/UiPrimitives';
import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { RecurringRenewal, RenewalFrequency } from '../types/domain';
import { confirmAction, showMessage } from '../utils/alerts';
import {
  annualEquivalentForRenewal,
  daysUntilDate,
  filterByScope,
  formatCurrency,
  formatShortDate,
  frequencyLabel,
  getCategoryDisplayName,
  monthlyReserveForRenewal,
  todayIsoDate,
  totalMonthlyReserve,
} from '../utils/finance';
import { dateInputError, parseAmountInput } from '../utils/input';

const FREQUENCIES: RenewalFrequency[] = ['annual', 'half_yearly', 'quarterly', 'monthly'];

export function RenewalsScreen({
  onOpenSettings,
  addRequestToken = 0,
  onAddRequestHandled,
}: {
  onOpenSettings: () => void;
  addRequestToken?: number;
  onAddRequestHandled?: () => void;
}) {
  const {
    renewals,
    categories,
    accounts,
    scope,
    prefs,
    currencySymbol,
    currencyCode,
    createRenewal,
    markRenewalPaid,
    deleteRenewal,
  } = useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();

  const [addOpen, setAddOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<RecurringRenewal | null>(null);
  const [createTxOnPay, setCreateTxOnPay] = useState(true);
  const [payAccountId, setPayAccountId] = useState('');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [frequency, setFrequency] = useState<RenewalFrequency>('annual');
  const [dueDate, setDueDate] = useState(todayIsoDate());
  const [provider, setProvider] = useState('');
  const [policyNumber, setPolicyNumber] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [autoDebit, setAutoDebit] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const expenseCategories = useMemo(
    () => categories.filter((c) => c.kind === 'expense' && c.parent_id !== null),
    [categories]
  );
  const scopedRenewals = useMemo(() => filterByScope(renewals, scope), [renewals, scope]);
  const monthlyReserve = useMemo(() => totalMonthlyReserve(scopedRenewals), [scopedRenewals]);
  const annualTotal = useMemo(
    () => scopedRenewals.reduce((sum, r) => sum + annualEquivalentForRenewal(r.amount, r.frequency), 0),
    [scopedRenewals]
  );
  const fmt = (value: number) => formatCurrency(value, currencySymbol, currencyCode);

  const openAddModal = useCallback(() => {
    setTitle('');
    setAmount('');
    setFrequency('annual');
    setDueDate(todayIsoDate());
    setProvider('');
    setPolicyNumber('');
    setAutoDebit(false);
    setSubmitted(false);
    setCategoryId(expenseCategories[0]?.id ?? '');
    setAccountId(prefs.last_used_account_id ?? accounts[0]?.id ?? '');
    setAddOpen(true);
  }, [accounts, expenseCategories, prefs.last_used_account_id]);

  // Centre-+ long-press "Add renewal" (App.tsx) opens this sheet.
  const handledTokenRef = useRef(0);
  useEffect(() => {
    if (addRequestToken > 0 && addRequestToken !== handledTokenRef.current) {
      handledTokenRef.current = addRequestToken;
      openAddModal();
      onAddRequestHandled?.();
    }
  }, [addRequestToken, onAddRequestHandled, openAddModal]);

  const parsedAmount = parseAmountInput(amount);
  const handleCreateRenewal = async () => {
    setSubmitted(true);
    if (!title.trim() || !Number.isFinite(parsedAmount) || parsedAmount <= 0 || dateInputError(dueDate)) {
      return;
    }
    try {
      await createRenewal({
        title: title.trim(),
        amount: parsedAmount,
        frequency,
        next_due_date: dueDate.trim(),
        category_id: categoryId || expenseCategories[0]?.id,
        account_id: accountId || null,
        provider: provider.trim() || null,
        policy_number: policyNumber.trim() || null,
        auto_debit: autoDebit,
        created_by: prefs.active_member_key,
        visibility: 'shared',
      });
      setAddOpen(false);
      showToast({ message: 'Renewal saved.' });
    } catch (err) {
      showMessage('Save failed', err instanceof Error ? err.message : 'Unable to save renewal.');
    }
  };

  const openPayModal = (item: RecurringRenewal) => {
    setPayTarget(item);
    setCreateTxOnPay(true);
    setPayAccountId(item.account_id ?? prefs.last_used_account_id ?? accounts[0]?.id ?? '');
  };

  const handleConfirmPaid = async () => {
    if (!payTarget) return;
    try {
      await markRenewalPaid({
        renewalId: payTarget.id,
        paidDate: todayIsoDate(),
        createTransaction: createTxOnPay,
        accountId: payAccountId || undefined,
        createdBy: prefs.active_member_key,
      });
      setPayTarget(null);
      showToast({
        message: createTxOnPay
          ? 'Marked paid. Expense recorded in Ledger.'
          : 'Marked paid. Next due date updated.',
      });
    } catch (err) {
      showMessage('Update failed', err instanceof Error ? err.message : 'Could not update renewal.');
    }
  };

  const handleDelete = (item: RecurringRenewal) => {
    confirmAction('Delete this renewal?', `"${item.title}" will be removed.`, 'Delete', () => {
      void deleteRenewal(item.id);
    });
  };

  return (
    <Screen>
      <AppHeader
        title="Renewals & Annual Bills"
        subtitle="Plan annual bills month by month"
        right={
          <View style={styles.headerActions}>
            <Button label="Add" icon="add" accessibilityLabel="Add renewal" onPress={openAddModal} />
            <SettingsAvatarButton onPress={onOpenSettings} />
          </View>
        }
      />
      <ScopeToggle />
      <Card style={styles.summaryCard}>
        <View style={styles.summaryRow}>
          <View style={styles.flex}>
            <Text style={styles.summaryLabel}>Set aside each month</Text>
            <Text style={styles.summaryValue}>{fmt(monthlyReserve)} / mo</Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.flex}>
            <Text style={styles.summaryLabel}>Total per year</Text>
            <Text style={styles.summarySecondary}>{fmt(annualTotal)} / yr</Text>
          </View>
        </View>
        <Text style={styles.summaryFormula}>
          Each renewal is spread across its cycle (annual ÷ 12, half-yearly ÷ 6, quarterly ÷ 3).
        </Text>
      </Card>

      {scopedRenewals.length === 0 ? (
        <EmptyState
          title="No renewals tracked"
          description="Add term life, medical insurance, vehicle service, or annual subscriptions."
          icon="calendar-outline"
          ctaLabel="Add renewal"
          onCtaPress={openAddModal}
        />
      ) : (
        scopedRenewals.map((item) => {
          const days = daysUntilDate(item.next_due_date);
          const reserve = monthlyReserveForRenewal(item);
          const urgencyColor = days < 0 ? colors.danger : days <= 30 ? colors.warning : colors.primary;
          const urgencyBg =
            days < 0 ? colors.expenseSoft : days <= 30 ? colors.warningSoft : colors.primarySoft;
          const urgencyLabel =
            days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? 'Due today' : `Due in ${days}d`;
          return (
            <Card key={item.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <Text style={styles.cardMeta}>
                    {getCategoryDisplayName(item.category_id, categoryMap)} · {frequencyLabel(item.frequency)}
                  </Text>
                </View>
                <MoneyText amount={item.amount} currencySymbol={currencySymbol} style={typography.heading} />
              </View>
              <View style={styles.badgeRow}>
                <Badge label={urgencyLabel} color={urgencyColor} backgroundColor={urgencyBg} />
                <Badge label={`Set aside ${fmt(reserve)}/mo`} color={colors.reserve} backgroundColor={colors.reserveSoft} />
                {item.auto_debit === 1 ? (
                  <Badge label="Auto-debit" color={colors.income} backgroundColor={colors.incomeSoft} />
                ) : null}
              </View>
              <Text style={styles.detailLine}>
                Next due: {formatShortDate(item.next_due_date)}
                {item.provider ? ` · ${item.provider}` : ''}
              </Text>
              {item.policy_number ? (
                <Text style={styles.detailLine}>Policy / Ref: {item.policy_number}</Text>
              ) : null}
              <View style={styles.cardActions}>
                <Button
                  label="Mark as Paid"
                  icon="checkmark-circle-outline"
                  accessibilityLabel={`Mark ${item.title} as paid`}
                  onPress={() => openPayModal(item)}
                  style={styles.flex}
                />
                <IconButton
                  icon="trash-outline"
                  label={`Delete ${item.title}`}
                  color={colors.textMuted}
                  onPress={() => handleDelete(item)}
                />
              </View>
            </Card>
          );
        })
      )}

      <BottomSheet visible={addOpen} title="Add Recurring Renewal" onClose={() => setAddOpen(false)}>
        <TextField
          label="Title"
          value={title}
          onChangeText={setTitle}
          placeholder="e.g., Term Life Insurance"
          error={submitted && !title.trim() ? 'Enter a name like "Medical Insurance".' : null}
        />
        <AmountField
          label="Amount"
          value={amount}
          onChangeText={setAmount}
          currencySymbol={currencySymbol}
          error={
            submitted && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)
              ? 'Enter a positive renewal amount.'
              : null
          }
        />
        <Text style={styles.groupLabel}>Frequency</Text>
        <View style={styles.chipsWrap}>
          {FREQUENCIES.map((freq) => (
            <Chip
              key={freq}
              label={frequencyLabel(freq)}
              selected={frequency === freq}
              onPress={() => setFrequency(freq)}
            />
          ))}
        </View>
        <DateField label="Next due date" value={dueDate} onChangeText={setDueDate} showError={submitted} />
        <Text style={styles.groupLabel}>Category</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {expenseCategories.map((cat) => (
            <Chip
              key={cat.id}
              label={getCategoryDisplayName(cat.id, categoryMap)}
              selected={categoryId === cat.id}
              onPress={() => setCategoryId(cat.id)}
            />
          ))}
        </ScrollView>
        <TextField label="Provider (optional)" value={provider} onChangeText={setProvider} placeholder="e.g., HDFC ERGO" />
        <TextField
          label="Policy / Ref Number (optional)"
          value={policyNumber}
          onChangeText={setPolicyNumber}
          placeholder="e.g., POL-123456"
        />
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>Auto-debit enabled</Text>
          <Switch
            accessibilityLabel="Auto-debit enabled"
            value={autoDebit}
            onValueChange={setAutoDebit}
            trackColor={{ false: colors.borderStrong, true: colors.primaryDark }}
            thumbColor={autoDebit ? colors.primary : colors.textMuted}
          />
        </View>
        <Button label="Save Renewal" onPress={() => void handleCreateRenewal()} />
      </BottomSheet>

      <BottomSheet
        visible={Boolean(payTarget)}
        title="Mark Renewal as Paid"
        onClose={() => setPayTarget(null)}
      >
        {payTarget ? (
          <>
            <Text style={styles.detailLine}>
              {payTarget.title} · {fmt(payTarget.amount)}
            </Text>
            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>Also record expense transaction</Text>
              <Switch
                accessibilityLabel="Also record expense transaction"
                value={createTxOnPay}
                onValueChange={setCreateTxOnPay}
                trackColor={{ false: colors.borderStrong, true: colors.primaryDark }}
                thumbColor={createTxOnPay ? colors.primary : colors.textMuted}
              />
            </View>
            {createTxOnPay ? (
              <>
                <Text style={styles.groupLabel}>Paid from account</Text>
                <View style={styles.chipsWrap}>
                  {accounts.map((acc) => (
                    <Chip
                      key={acc.id}
                      label={acc.name}
                      selected={payAccountId === acc.id}
                      onPress={() => setPayAccountId(acc.id)}
                    />
                  ))}
                </View>
              </>
            ) : null}
            <View style={styles.confirmActions}>
              <Button label="Cancel" variant="secondary" onPress={() => setPayTarget(null)} style={styles.flex} />
              <Button label="Confirm Paid" onPress={() => void handleConfirmPaid()} style={styles.flex} />
            </View>
          </>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    summaryCard: { gap: spacing.sm, borderColor: colors.reserve },
    summaryRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    divider: { width: 1, alignSelf: 'stretch', backgroundColor: colors.border },
    summaryLabel: { ...typography.caption, color: colors.textSecondary, fontWeight: '600' },
    summaryValue: {
      ...typography.title,
      color: colors.reserve,
      fontVariant: ['tabular-nums'],
    },
    summarySecondary: {
      ...typography.heading,
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    summaryFormula: { ...typography.caption, color: colors.textMuted },
    card: { gap: spacing.sm },
    cardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
    cardTitle: { ...typography.bodyStrong, color: colors.text },
    cardMeta: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
    badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    detailLine: { ...typography.body, color: colors.textSecondary },
    cardActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    groupLabel: { ...typography.label, color: colors.textSecondary },
    chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    chipsRow: { gap: spacing.sm, paddingVertical: spacing.xs },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 44,
      gap: spacing.md,
    },
    switchLabel: { ...typography.body, color: colors.text, flex: 1 },
    confirmActions: { flexDirection: 'row', gap: spacing.md },
  });
