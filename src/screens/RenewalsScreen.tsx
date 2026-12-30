import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { Button, IconButton } from '../components/Button';
import { Chip } from '../components/Chip';
import { SettingsAvatarButton } from '../components/HeaderActions';
import { MoneyText, ProgressBar } from '../components/ListRow';
import { RenewalFormSheet } from '../components/RenewalFormSheet';
import { AppHeader, BottomSheet, Screen } from '../components/Screen';
import { ScopeToggle } from '../components/ScopeToggle';
import { WorkspaceSwitcher } from '../components/WorkspaceSwitcher';
import { useToast } from '../components/Toast';
import { Badge, Card, EmptyState, SectionHeader } from '../components/UiPrimitives';
import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { RecurringRenewal } from '../types/domain';
import { showMessage } from '../utils/alerts';
import {
  annualEquivalentForRenewal,
  daysUntilDate,
  filterByScope,
  formatCurrency,
  formatShortDate,
  frequencyLabel,
  getCategoryDisplayName,
  groupRenewalsByDue,
  monthlyReserveForRenewal,
  reserveProgressForRenewal,
  todayIsoDate,
  totalMonthlyReserve,
} from '../utils/finance';
import { renewalAuditByProvider, renewalPriceChange, reserveHealth } from '../utils/reminders';

/**
 * Renewals (UI-4, DESIGN §5.6): grouped by urgency, reserve progress per
 * card, edit + delete-with-Undo. D2 scope filter applies as everywhere.
 */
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
    transactions,
    categories,
    accounts,
    scope,
    prefs,
    currencySymbol,
    currencyCode,
    markRenewalPaid,
    canWriteActive,
    deleteRenewal,
    restoreRenewal,
  } = useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringRenewal | null>(null);
  const [payTarget, setPayTarget] = useState<RecurringRenewal | null>(null);
  const [createTxOnPay, setCreateTxOnPay] = useState(true);
  const [payAccountId, setPayAccountId] = useState('');

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const scopedRenewals = useMemo(() => filterByScope(renewals, scope), [renewals, scope]);
  const groups = useMemo(() => groupRenewalsByDue(scopedRenewals), [scopedRenewals]);
  const monthlyReserve = useMemo(() => totalMonthlyReserve(scopedRenewals), [scopedRenewals]);
  const annualTotal = useMemo(
    () => scopedRenewals.reduce((sum, r) => sum + annualEquivalentForRenewal(r.amount, r.frequency), 0),
    [scopedRenewals]
  );
  const health = useMemo(() => reserveHealth(scopedRenewals), [scopedRenewals]);
  const audit = useMemo(
    () => renewalAuditByProvider(scopedRenewals, categories),
    [scopedRenewals, categories]
  );
  const fmt = (value: number) => formatCurrency(value, currencySymbol, currencyCode);

  const openAdd = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const handledTokenRef = useRef(0);
  useEffect(() => {
    if (addRequestToken > 0 && addRequestToken !== handledTokenRef.current) {
      handledTokenRef.current = addRequestToken;
      setEditing(null);
      setFormOpen(true);
      onAddRequestHandled?.();
    }
  }, [addRequestToken, onAddRequestHandled]);

  const openPayModal = (item: RecurringRenewal) => {
    setPayTarget(item);
    setCreateTxOnPay(accounts.length > 0);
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
        createdBy: prefs.active_member_id,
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

  const handleDelete = async (item: RecurringRenewal) => {
    await deleteRenewal(item.id);
    showToast({
      message: `Deleted “${item.title}”`,
      actionLabel: 'Undo',
      onAction: () => void restoreRenewal(item.id),
    });
  };

  return (
    <Screen>
      <AppHeader
        title="Renewals & Annual Bills"
        subtitle="Plan annual bills month by month"
        right={
          <View style={styles.headerActions}>
            <Button label="Add" icon="add" accessibilityLabel="Add renewal" disabled={!canWriteActive} onPress={openAdd} />
            <SettingsAvatarButton onPress={onOpenSettings} />
          </View>
        }
      />
      <WorkspaceSwitcher />
      <ScopeToggle />
      <Card style={styles.summaryCard}>
        <View style={styles.summaryRow}>
          <View style={styles.flex}>
            <Text style={styles.summaryLabel}>Set aside each month</Text>
            <Text style={styles.summaryValue} adjustsFontSizeToFit numberOfLines={1}>
              {fmt(monthlyReserve)} / mo
            </Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.flex}>
            <Text style={styles.summaryLabel}>Total per year</Text>
            <Text style={styles.summarySecondary} adjustsFontSizeToFit numberOfLines={1}>
              {fmt(annualTotal)} / yr
            </Text>
          </View>
        </View>
        <Text style={styles.summaryFormula}>
          Saving {fmt(monthlyReserve)} every month covers all these bills when they fall due.
          Each renewal is spread across its cycle (annual ÷ 12, half-yearly ÷ 6, quarterly ÷ 3).
        </Text>
      </Card>

      {health.behindCount > 0 ? (
        <Card style={styles.healthCard}>
          <Text style={styles.healthTitle}>Set aside {fmt(health.behindTotal)} more</Text>
          <Text style={styles.summaryFormula}>
            {health.behindCount} renewal{health.behindCount === 1 ? ' is' : 's are'} due within
            30 days with more than a month&apos;s set-aside still to find. The plan so far does not
            cover {health.behindCount === 1 ? 'it' : 'them'} yet.
          </Text>
        </Card>
      ) : null}
      {audit.length > 1 ? (
        <Card style={styles.summaryCard}>
          <SectionHeader title="Where the yearly money goes" />
          {audit.slice(0, 5).map((group) => (
            <View key={group.label} style={styles.auditRow}>
              <Text style={styles.detailLine}>
                {group.label} · {group.count} renewal{group.count === 1 ? '' : 's'}
              </Text>
              <Text style={styles.progressLabel}>{fmt(group.annualTotal)} / yr</Text>
            </View>
          ))}
        </Card>
      ) : null}

      {scopedRenewals.length === 0 ? (
        <EmptyState
          title="No renewals tracked"
          description="Add term life, medical insurance, vehicle service, or annual subscriptions."
          icon="calendar-outline"
          ctaLabel="Add renewal"
          onCtaPress={openAdd}
        />
      ) : (
        groups.map((group) => (
          <View key={group.key} style={styles.group}>
            <SectionHeader title={group.label} />
            {group.renewals.map((item) => {
              const days = daysUntilDate(item.next_due_date);
              const reserve = monthlyReserveForRenewal(item);
              const progress = reserveProgressForRenewal(item);
              const urgencyColor =
                days < 0 ? colors.danger : days <= 30 ? colors.warning : colors.primary;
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
                        {getCategoryDisplayName(item.category_id, categoryMap)} ·{' '}
                        {frequencyLabel(item.frequency)}
                      </Text>
                    </View>
                    <MoneyText amount={item.amount} currencySymbol={currencySymbol} style={typography.heading} />
                  </View>
                  <View style={styles.badgeRow}>
                    <Badge label={urgencyLabel} color={urgencyColor} backgroundColor={urgencyBg} />
                    <Badge
                      label={`Set aside ${fmt(reserve)}/mo`}
                      color={colors.reserve}
                      backgroundColor={colors.reserveSoft}
                    />
                    {item.auto_debit === 1 ? (
                      <Badge label="Auto-debit" color={colors.income} backgroundColor={colors.incomeSoft} />
                    ) : null}
                    {item.visibility === 'private' ? (
                      <Badge label="Private" color={colors.textSecondary} backgroundColor={colors.surface} />
                    ) : null}
                    {item.is_sample === 1 ? (
                      <Badge label="Sample" color={colors.warning} backgroundColor={colors.warningSoft} />
                    ) : null}
                  </View>
                  <ProgressBar
                    fraction={progress.fraction}
                    accessibilityLabel={`${fmt(progress.setAside)} of ${fmt(progress.target)} set aside for ${item.title}`}
                  />
                  <Text style={styles.progressLabel}>
                    {fmt(progress.setAside)} of {fmt(progress.target)} set aside
                  </Text>
                  <Text style={styles.detailLine}>
                    Next due: {formatShortDate(item.next_due_date)}
                    {item.provider ? ` · ${item.provider}` : ''}
                  </Text>
                  {item.policy_number ? (
                    <Text style={styles.detailLine}>Policy / Ref: {item.policy_number}</Text>
                  ) : null}
                  {days <= 30 && progress.target - progress.setAside > 0.5 ? (
                    <Text style={styles.detailLine}>
                      Still to set aside: {fmt(Math.max(0, progress.target - progress.setAside))}
                    </Text>
                  ) : null}
                  {(() => {
                    const change = renewalPriceChange(item, transactions);
                    return change ? (
                      <Text style={styles.detailLine}>
                        Price changed: last paid {fmt(change.latestAmount)}, before that{' '}
                        {fmt(change.previousAmount)} ({change.difference > 0 ? '+' : ''}
                        {fmt(change.difference)}).
                      </Text>
                    ) : null;
                  })()}
                  {item.reminders_enabled === 0 ? (
                    <Text style={styles.summaryFormula}>Reminders off for this renewal.</Text>
                  ) : null}
                  <View style={styles.cardActions}>
                    <Button
                      label="Mark as Paid"
                      icon="checkmark-circle-outline"
                      disabled={!canWriteActive}
                      accessibilityLabel={`Mark ${item.title} as paid`}
                      onPress={() => openPayModal(item)}
                      style={styles.flex}
                    />
                    {canWriteActive ? (
                      <>
                        <IconButton
                          icon="create-outline"
                          label={`Edit ${item.title}`}
                          onPress={() => {
                            setEditing(item);
                            setFormOpen(true);
                          }}
                        />
                        <IconButton
                          icon="trash-outline"
                          label={`Delete ${item.title}`}
                          color={colors.textMuted}
                          onPress={() => void handleDelete(item)}
                        />
                      </>
                    ) : null}
                  </View>
                </Card>
              );
            })}
          </View>
        ))
      )}

      <RenewalFormSheet
        key={`${editing?.id ?? 'new'}-${formOpen ? 'open' : 'closed'}`}
        visible={formOpen}
        editing={editing}
        onClose={() => setFormOpen(false)}
      />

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
              accounts.length > 0 ? (
                <>
                  <Text style={styles.groupLabel}>Paid from account</Text>
                  <View style={styles.chipsWrap}>
                    {accounts.map((acc) => (
                      <Chip
                        key={acc.id}
                        label={acc.name}
                        selected={payAccountId === acc.id}
                        accessibilityLabel={`Paid from ${acc.name}`}
                        onPress={() => setPayAccountId(acc.id)}
                      />
                    ))}
                  </View>
                </>
              ) : (
                <Text style={styles.detailLine}>
                  Add an account in Settings first, or turn this off to just move the due date.
                </Text>
              )
            ) : null}
            <View style={styles.confirmActions}>
              <Button label="Cancel" variant="secondary" onPress={() => setPayTarget(null)} style={styles.flex} />
              <Button
                label="Confirm Paid"
                onPress={() => void handleConfirmPaid()}
                disabled={createTxOnPay && !payAccountId}
                style={styles.flex}
              />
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
    summaryValue: { ...typography.title, color: colors.reserve, fontVariant: ['tabular-nums'] },
    summarySecondary: { ...typography.heading, color: colors.text, fontVariant: ['tabular-nums'] },
    summaryFormula: { ...typography.caption, color: colors.textMuted },
    group: { gap: spacing.md },
    healthCard: { gap: spacing.sm, borderColor: colors.warning },
    healthTitle: { ...typography.bodyStrong, color: colors.warning },
    auditRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
    card: { gap: spacing.sm },
    cardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
    cardTitle: { ...typography.bodyStrong, color: colors.text },
    cardMeta: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
    badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    progressLabel: { ...typography.caption, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
    detailLine: { ...typography.body, color: colors.textSecondary },
    cardActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    groupLabel: { ...typography.label, color: colors.textSecondary },
    chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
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
