import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ScopeToggle } from '../components/ScopeToggle';
import { Badge, Card, EmptyState } from '../components/UiPrimitives';
import { theme } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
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

const FREQUENCIES: RenewalFrequency[] = ['annual', 'half_yearly', 'quarterly', 'monthly'];

export function RenewalsScreen() {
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

  const [addOpen, setAddOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<RecurringRenewal | null>(null);
  const [createTxOnPay, setCreateTxOnPay] = useState(true);
  const [payAccountId, setPayAccountId] = useState('');

  // Add form state
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [frequency, setFrequency] = useState<RenewalFrequency>('annual');
  const [dueDate, setDueDate] = useState(todayIsoDate());
  const [provider, setProvider] = useState('');
  const [policyNumber, setPolicyNumber] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [autoDebit, setAutoDebit] = useState(false);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const expenseCategories = useMemo(
    () => categories.filter((c) => c.kind === 'expense' && c.parent_id !== null),
    [categories]
  );

  const scopedRenewals = useMemo(() => filterByScope(renewals, scope), [renewals, scope]);
  const monthlyReserve = useMemo(() => totalMonthlyReserve(scopedRenewals), [scopedRenewals]);
  const annualTotal = useMemo(
    () =>
      scopedRenewals.reduce(
        (sum, r) => sum + annualEquivalentForRenewal(r.amount, r.frequency),
        0
      ),
    [scopedRenewals]
  );

  const fmt = (value: number) => formatCurrency(value, currencySymbol, currencyCode);

  const openAddModal = () => {
    setTitle('');
    setAmount('');
    setFrequency('annual');
    setDueDate(todayIsoDate());
    setProvider('');
    setPolicyNumber('');
    setAutoDebit(false);
    setCategoryId(expenseCategories[0]?.id ?? '');
    setAccountId(prefs.last_used_account_id ?? accounts[0]?.id ?? '');
    setAddOpen(true);
  };

  const handleCreateRenewal = async () => {
    const parsedAmount = Number(amount.replace(/,/g, '').trim());
    if (!title.trim()) {
      showMessage('Missing title', 'Enter a name like "Medical Insurance" or "Car Service".');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      showMessage('Invalid amount', 'Enter a positive renewal amount.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim())) {
      showMessage('Invalid due date', 'Use YYYY-MM-DD format.');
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
      showMessage(
        'Renewal marked paid',
        createTxOnPay
          ? 'Next due date advanced and matching expense recorded in Ledger.'
          : 'Next due date advanced cleanly.'
      );
    } catch (err) {
      showMessage('Update failed', err instanceof Error ? err.message : 'Could not update renewal.');
    }
  };

  const handleDelete = (item: RecurringRenewal) => {
    confirmAction(
      'Soft-delete renewal?',
      `"${item.title}" will be archived (is_deleted = 1).`,
      'Delete',
      () => {
        void deleteRenewal(item.id);
      }
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <View>
            <Text style={styles.heading}>Renewals & Sinking Funds</Text>
            <Text style={styles.subheading}>Plan annual bills month by month</Text>
          </View>
          <Pressable onPress={openAddModal} style={styles.addBtn}>
            <Ionicons name="add" size={18} color={theme.colors.background} />
            <Text style={styles.addBtnText}>Add</Text>
          </Pressable>
        </View>

        <ScopeToggle />

        <Card style={styles.summaryCard}>
          <View style={styles.summaryRow}>
            <View style={styles.flex}>
              <Text style={styles.summaryLabel}>Monthly Reserve Needed</Text>
              <Text style={styles.summaryValue}>{fmt(monthlyReserve)} / mo</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.flex}>
              <Text style={styles.summaryLabel}>Annualized Total</Text>
              <Text style={styles.summarySecondary}>{fmt(annualTotal)} / yr</Text>
            </View>
          </View>
          <Text style={styles.summaryFormula}>
            Formula: each renewal is prorated (annual ÷ 12, half-yearly ÷ 6, quarterly ÷ 3).
          </Text>
        </Card>

        {scopedRenewals.length === 0 ? (
          <EmptyState
            title="No renewals tracked"
            description="Add term life, medical insurance, vehicle service, or annual subscriptions."
          />
        ) : (
          scopedRenewals.map((item) => {
            const days = daysUntilDate(item.next_due_date);
            const reserve = monthlyReserveForRenewal(item);
            const urgencyColor =
              days < 0
                ? theme.colors.danger
                : days <= 30
                  ? theme.colors.warning
                  : theme.colors.primary;
            const urgencyBg =
              days < 0
                ? theme.colors.expenseSoft
                : days <= 30
                  ? theme.colors.warningSoft
                  : theme.colors.primarySoft;
            const urgencyLabel =
              days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? 'Due today' : `Due in ${days}d`;

            return (
              <Card key={item.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={styles.flex}>
                    <Text style={styles.cardTitle}>{item.title}</Text>
                    <Text style={styles.cardMeta}>
                      {getCategoryDisplayName(item.category_id, categoryMap)} ·{' '}
                      {frequencyLabel(item.frequency)}
                    </Text>
                  </View>
                  <Text style={styles.cardAmount}>{fmt(item.amount)}</Text>
                </View>

                <View style={styles.badgeRow}>
                  <Badge label={urgencyLabel} color={urgencyColor} backgroundColor={urgencyBg} />
                  <Badge
                    label={`Reserve ${fmt(reserve)}/mo`}
                    color={theme.colors.purple}
                    backgroundColor={theme.colors.purpleSoft}
                  />
                  {item.auto_debit === 1 ? (
                    <Badge
                      label="Auto-debit"
                      color={theme.colors.income}
                      backgroundColor={theme.colors.incomeSoft}
                    />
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
                  <Pressable style={styles.paidBtn} onPress={() => openPayModal(item)}>
                    <Ionicons name="checkmark-circle-outline" size={16} color={theme.colors.background} />
                    <Text style={styles.paidBtnText}>Mark as Paid</Text>
                  </Pressable>
                  <Pressable onPress={() => handleDelete(item)} style={styles.iconBtn}>
                    <Ionicons name="trash-outline" size={17} color={theme.colors.textMuted} />
                  </Pressable>
                </View>
              </Card>
            );
          })
        )}
      </ScrollView>

      {/* Add Renewal Modal */}
      <Modal visible={addOpen} animationType="slide" transparent onRequestClose={() => setAddOpen(false)}>
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Add Recurring Renewal</Text>
              <Pressable onPress={() => setAddOpen(false)}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
              <Text style={styles.label}>Title</Text>
              <TextInput
                style={styles.input}
                value={title}
                onChangeText={setTitle}
                placeholder="e.g., Term Life Insurance"
                placeholderTextColor={theme.colors.textMuted}
              />

              <Text style={styles.label}>Amount ({currencySymbol})</Text>
              <TextInput
                style={styles.input}
                value={amount}
                onChangeText={setAmount}
                placeholder="24000"
                placeholderTextColor={theme.colors.textMuted}
                keyboardType="decimal-pad"
              />

              <Text style={styles.label}>Frequency</Text>
              <View style={styles.chipsWrap}>
                {FREQUENCIES.map((freq) => (
                  <Pressable
                    key={freq}
                    onPress={() => setFrequency(freq)}
                    style={[styles.chip, frequency === freq && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, frequency === freq && styles.chipTextActive]}>
                      {frequencyLabel(freq)}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.label}>Next Due Date (YYYY-MM-DD)</Text>
              <TextInput
                style={styles.input}
                value={dueDate}
                onChangeText={setDueDate}
                placeholder="2027-02-15"
                placeholderTextColor={theme.colors.textMuted}
                autoCapitalize="none"
              />

              <Text style={styles.label}>Category</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                {expenseCategories.map((cat) => (
                  <Pressable
                    key={cat.id}
                    onPress={() => setCategoryId(cat.id)}
                    style={[styles.chip, categoryId === cat.id && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, categoryId === cat.id && styles.chipTextActive]}>
                      {getCategoryDisplayName(cat.id, categoryMap)}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>

              <Text style={styles.label}>Provider (optional)</Text>
              <TextInput
                style={styles.input}
                value={provider}
                onChangeText={setProvider}
                placeholder="e.g., HDFC ERGO"
                placeholderTextColor={theme.colors.textMuted}
              />

              <Text style={styles.label}>Policy / Ref Number (optional)</Text>
              <TextInput
                style={styles.input}
                value={policyNumber}
                onChangeText={setPolicyNumber}
                placeholder="e.g., POL-123456"
                placeholderTextColor={theme.colors.textMuted}
              />

              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>Auto-debit enabled</Text>
                <Switch
                  value={autoDebit}
                  onValueChange={setAutoDebit}
                  trackColor={{ false: theme.colors.borderStrong, true: theme.colors.primaryDark }}
                  thumbColor={autoDebit ? theme.colors.primary : theme.colors.textMuted}
                />
              </View>

              <Pressable style={styles.saveBtn} onPress={handleCreateRenewal}>
                <Text style={styles.saveBtnText}>Save Renewal</Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Mark as Paid Modal */}
      <Modal
        visible={Boolean(payTarget)}
        animationType="fade"
        transparent
        onRequestClose={() => setPayTarget(null)}
      >
        <View style={styles.centerBackdrop}>
          <Card style={styles.confirmCard}>
            <Text style={styles.sheetTitle}>Mark Renewal as Paid</Text>
            {payTarget ? (
              <>
                <Text style={styles.detailLine}>
                  {payTarget.title} · {fmt(payTarget.amount)}
                </Text>
                <View style={styles.switchRow}>
                  <Text style={styles.switchLabel}>Also record expense transaction</Text>
                  <Switch
                    value={createTxOnPay}
                    onValueChange={setCreateTxOnPay}
                    trackColor={{ false: theme.colors.borderStrong, true: theme.colors.primaryDark }}
                    thumbColor={createTxOnPay ? theme.colors.primary : theme.colors.textMuted}
                  />
                </View>

                {createTxOnPay ? (
                  <>
                    <Text style={styles.label}>Paid from account</Text>
                    <View style={styles.chipsWrap}>
                      {accounts.map((acc) => (
                        <Pressable
                          key={acc.id}
                          onPress={() => setPayAccountId(acc.id)}
                          style={[styles.chip, payAccountId === acc.id && styles.chipActive]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              payAccountId === acc.id && styles.chipTextActive,
                            ]}
                          >
                            {acc.name}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </>
                ) : null}

                <View style={styles.confirmActions}>
                  <Pressable style={styles.cancelBtn} onPress={() => setPayTarget(null)}>
                    <Text style={styles.cancelBtnText}>Cancel</Text>
                  </Pressable>
                  <Pressable style={styles.paidConfirmBtn} onPress={handleConfirmPaid}>
                    <Text style={styles.paidBtnText}>Confirm Paid</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </Card>
        </View>
      </Modal>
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
  },
  heading: {
    color: theme.colors.text,
    fontSize: theme.fontSize.xl,
    fontWeight: '800',
  },
  subheading: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
    marginTop: 2,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 9,
    borderRadius: theme.radius.pill,
  },
  addBtnText: {
    color: theme.colors.background,
    fontSize: theme.fontSize.sm,
    fontWeight: '700',
  },
  summaryCard: {
    gap: theme.spacing.sm,
    borderColor: 'rgba(167, 139, 250, 0.35)',
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  flex: {
    flex: 1,
  },
  divider: {
    width: 1,
    height: 36,
    backgroundColor: theme.colors.border,
  },
  summaryLabel: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
  },
  summaryValue: {
    color: theme.colors.purple,
    fontSize: theme.fontSize.lg,
    fontWeight: '800',
    marginTop: 2,
  },
  summarySecondary: {
    color: theme.colors.text,
    fontSize: theme.fontSize.lg,
    fontWeight: '800',
    marginTop: 2,
  },
  summaryFormula: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
  },
  card: {
    gap: theme.spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  cardTitle: {
    color: theme.colors.text,
    fontSize: theme.fontSize.md,
    fontWeight: '700',
  },
  cardMeta: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
    marginTop: 2,
  },
  cardAmount: {
    color: theme.colors.text,
    fontSize: theme.fontSize.lg,
    fontWeight: '800',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  detailLine: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(38, 52, 73, 0.7)',
  },
  paidBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: theme.colors.income,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 8,
    borderRadius: theme.radius.pill,
  },
  paidBtnText: {
    color: theme.colors.background,
    fontSize: theme.fontSize.xs,
    fontWeight: '700',
  },
  iconBtn: {
    padding: 6,
  },
  backdrop: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    maxHeight: '88%',
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: theme.spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  sheetTitle: {
    color: theme.colors.text,
    fontSize: theme.fontSize.lg,
    fontWeight: '700',
  },
  closeText: {
    color: theme.colors.primary,
    fontSize: theme.fontSize.md,
    fontWeight: '600',
  },
  form: {
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  label: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
    marginTop: 4,
  },
  input: {
    backgroundColor: theme.colors.card,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    color: theme.colors.text,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: Platform.OS === 'ios' ? 12 : 9,
    fontSize: theme.fontSize.md,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chipsRow: {
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    backgroundColor: theme.colors.card,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 7,
  },
  chipActive: {
    backgroundColor: theme.colors.primaryDark,
    borderColor: theme.colors.primary,
  },
  chipText: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
  },
  chipTextActive: {
    color: theme.colors.white,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  switchLabel: {
    color: theme.colors.text,
    fontSize: theme.fontSize.sm,
    fontWeight: '600',
    flex: 1,
  },
  saveBtn: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: theme.spacing.sm,
  },
  saveBtnText: {
    color: theme.colors.background,
    fontSize: theme.fontSize.md,
    fontWeight: '700',
  },
  centerBackdrop: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'center',
    padding: theme.spacing.lg,
  },
  confirmCard: {
    gap: theme.spacing.md,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    marginTop: 4,
  },
  cancelBtn: {
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: 10,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cardElevated,
  },
  cancelBtnText: {
    color: theme.colors.textSecondary,
    fontWeight: '600',
    fontSize: theme.fontSize.sm,
  },
  paidConfirmBtn: {
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: 10,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.income,
  },
});
