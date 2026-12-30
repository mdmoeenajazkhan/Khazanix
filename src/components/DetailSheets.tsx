import { useMemo, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { RecurringRenewal, Transaction } from '../types/domain';
import { showMessage } from '../utils/alerts';
import {
  daysUntilDate,
  formatCurrency,
  formatShortDate,
  frequencyLabel,
  getCategoryDisplayName,
  monthlyReserveForRenewal,
  reserveProgressForRenewal,
  todayIsoDate,
} from '../utils/finance';
import { Button } from './Button';
import { Chip } from './Chip';
import { Avatar, ListRow, MoneyText, ProgressBar } from './ListRow';
import { RenewalFormSheet } from './RenewalFormSheet';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';
import { QuickAddModal } from './QuickAddModal';
import { Badge } from './UiPrimitives';

function DetailLine({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.line}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={styles.lineValue}>{value}</Text>
    </View>
  );
}

/**
 * Renewal detail: key fields, reserve progress, Mark as Paid and Edit
 * (UI-4) reusing the shared renewal form sheet.
 */
export function RenewalDetailSheet({
  renewal,
  onClose,
}: {
  renewal: RecurringRenewal | null;
  onClose: () => void;
}) {
  const { accounts, categories, prefs, currencySymbol, currencyCode, markRenewalPaid, canWriteActive, getMemberLabel, getMemberColor } =
    useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();
  const [createTx, setCreateTx] = useState(true);
  const [accountId, setAccountId] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const fmt = (value: number) => formatCurrency(value, currencySymbol, currencyCode);

  const effectiveAccountId =
    accountId || renewal?.account_id || prefs.last_used_account_id || accounts[0]?.id || '';

  const handlePaid = async () => {
    if (!renewal || busy) return;
    setBusy(true);
    try {
      await markRenewalPaid({
        renewalId: renewal.id,
        paidDate: todayIsoDate(),
        createTransaction: createTx,
        accountId: effectiveAccountId || undefined,
        createdBy: prefs.active_member_id,
      });
      onClose();
      showToast({
        message: createTx
          ? 'Marked paid. Expense recorded in Ledger.'
          : 'Marked paid. Next due date updated.',
      });
    } catch (err) {
      showMessage('Update failed', err instanceof Error ? err.message : 'Could not update renewal.');
    } finally {
      setBusy(false);
    }
  };

  const days = renewal ? daysUntilDate(renewal.next_due_date) : 0;
  const dueLabel =
    days < 0 ? `${Math.abs(days)} days overdue` : days === 0 ? 'Due today' : `Due in ${days} days`;

  const progress = renewal ? reserveProgressForRenewal(renewal) : null;

  return (
    <>
    <BottomSheet visible={Boolean(renewal) && !editing} title={renewal?.title ?? 'Renewal'} onClose={onClose}>
      {renewal ? (
        <>
          <View style={styles.amountRow}>
            <MoneyText amount={renewal.amount} currencySymbol={currencySymbol} style={typography.display} />
            <Badge
              label={dueLabel}
              color={days < 0 ? colors.danger : days <= 30 ? colors.warning : colors.primary}
              backgroundColor={
                days < 0 ? colors.expenseSoft : days <= 30 ? colors.warningSoft : colors.primarySoft
              }
            />
          </View>
          <DetailLine label="Next due" value={formatShortDate(renewal.next_due_date)} />
          <DetailLine label="Frequency" value={frequencyLabel(renewal.frequency)} />
          <DetailLine
            label="Set aside"
            value={`${fmt(monthlyReserveForRenewal(renewal))} each month`}
          />
          {progress ? (
            <>
              <ProgressBar
                fraction={progress.fraction}
                accessibilityLabel={`${fmt(progress.setAside)} of ${fmt(progress.target)} set aside`}
              />
              <Text style={styles.notes}>
                {fmt(progress.setAside)} of {fmt(progress.target)} set aside
              </Text>
            </>
          ) : null}
          <DetailLine
            label="Category"
            value={getCategoryDisplayName(renewal.category_id, categoryMap)}
          />
          {renewal.provider ? <DetailLine label="Provider" value={renewal.provider} /> : null}
          {renewal.policy_number ? (
            <DetailLine label="Policy / Ref" value={renewal.policy_number} />
          ) : null}
          <DetailLine label="Auto-debit" value={renewal.auto_debit === 1 ? 'On' : 'Off'} />
          <ListRow
            title={getMemberLabel(renewal.created_by)}
            subtitle="Added by"
            leading={
              <Avatar
                name={getMemberLabel(renewal.created_by)}
                color={getMemberColor(renewal.created_by)}
                size={32}
              />
            }
          />
          {renewal.notes ? <Text style={styles.notes}>{renewal.notes}</Text> : null}

          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Also record expense in Ledger</Text>
            <Switch
              accessibilityLabel="Also record expense in Ledger"
              value={createTx}
              onValueChange={setCreateTx}
              trackColor={{ false: colors.borderStrong, true: colors.primaryDark }}
              thumbColor={createTx ? colors.primary : colors.textMuted}
            />
          </View>
          {createTx ? (
            <>
              <Text style={styles.groupLabel}>Paid from account</Text>
              <View style={styles.chipsWrap}>
                {accounts.map((acc) => (
                  <Chip
                    key={acc.id}
                    label={acc.name}
                    selected={effectiveAccountId === acc.id}
                    onPress={() => setAccountId(acc.id)}
                  />
                ))}
              </View>
            </>
          ) : null}
          <Button
            label="Edit renewal"
            variant="secondary"
            icon="create-outline"
            accessibilityLabel={`Edit ${renewal.title}`}
            disabled={!canWriteActive}
            onPress={() => setEditing(true)}
          />
          <Button
            label={busy ? 'Saving…' : 'Mark as Paid'}
            icon="checkmark-circle-outline"
            accessibilityLabel={`Mark ${renewal.title} as paid`}
            disabled={!canWriteActive}
            onPress={() => void handlePaid()}
          />
        </>
      ) : null}
    </BottomSheet>
    <RenewalFormSheet
      key={renewal?.id ?? 'none'}
      visible={editing && Boolean(renewal)}
      editing={renewal}
      onClose={() => {
        setEditing(false);
        onClose();
      }}
    />
    </>
  );
}

/** Transaction detail with Edit (Quick Add form) and Delete + Undo (UI-3). */
export function TransactionDetailSheet({
  transaction,
  onClose,
}: {
  transaction: Transaction | null;
  onClose: () => void;
}) {
  const { accounts, categories, currencySymbol, canWriteActive, getMemberLabel, getMemberColor, deleteTransaction, restoreTransaction } =
    useAppData();
  const { showToast } = useToast();
  const styles = useThemedStyles(createStyles);
  const [editing, setEditing] = useState(false);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  return (
    <>
    <BottomSheet
      visible={Boolean(transaction) && !editing}
      title={transaction?.title ?? 'Entry'}
      onClose={onClose}
    >
      {transaction ? (
        <>
          <MoneyText
            amount={transaction.type === 'income' ? transaction.amount : -transaction.amount}
            currencySymbol={currencySymbol}
            signed
            style={typography.display}
          />
          <DetailLine label="Type" value={transaction.type === 'income' ? 'Income' : 'Expense'} />
          <DetailLine label="Date" value={formatShortDate(transaction.occurred_at)} />
          <DetailLine
            label="Category"
            value={getCategoryDisplayName(transaction.category_id, categoryMap)}
          />
          <DetailLine
            label="Account"
            value={accountMap.get(transaction.account_id)?.name ?? 'Account'}
          />
          {transaction.trip_tag ? <DetailLine label="Trip" value={transaction.trip_tag} /> : null}
          {(transaction.tags?.length ?? 0) > 0 ? (
            <DetailLine label="Tags" value={transaction.tags!.map((x) => `#${x}`).join(' ')} />
          ) : null}
          {(transaction.split_lines?.length ?? 0) >= 2 ? (
            <>
              <DetailLine label="Split" value="Across categories (total counted once)" />
              {transaction.split_lines!.map((line, i) => (
                <DetailLine key={i} label={getCategoryDisplayName(line.category_id, categoryMap)}
                  value={`${currencySymbol}${line.amount.toLocaleString('en-IN')}`} />
              ))}
            </>
          ) : null}
          <DetailLine
            label="Visibility"
            value={transaction.visibility === 'private' ? 'Private' : 'Shared'}
          />
          <ListRow
            title={getMemberLabel(transaction.created_by)}
            subtitle="Added by"
            leading={
              <Avatar
                name={getMemberLabel(transaction.created_by)}
                color={getMemberColor(transaction.created_by)}
                size={32}
              />
            }
          />
          {transaction.notes ? <Text style={styles.notes}>{transaction.notes}</Text> : null}
          <View style={styles.actionsRow}>
            <View style={styles.actionFlex}>
              <Button
                label="Edit"
                icon="create-outline"
                accessibilityLabel={`Edit ${transaction.title}`}
                disabled={!canWriteActive}
                onPress={() => setEditing(true)}
              />
            </View>
            <View style={styles.actionFlex}>
              <Button
                label="Delete"
                variant="danger"
                icon="trash-outline"
                accessibilityLabel={`Delete ${transaction.title}`}
                disabled={!canWriteActive}
                onPress={() => {
                  const id = transaction.id;
                  onClose();
                  void deleteTransaction(id).then(() =>
                    showToast({
                      message: 'Entry deleted.',
                      actionLabel: 'Undo',
                      onAction: () => void restoreTransaction(id),
                    })
                  );
                }}
              />
            </View>
          </View>
        </>
      ) : null}
    </BottomSheet>
    <QuickAddModal
      visible={editing && Boolean(transaction)}
      editing={transaction}
      onClose={() => {
        setEditing(false);
        onClose();
      }}
    />
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    amountRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
      flexWrap: 'wrap',
    },
    line: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: spacing.lg,
      paddingVertical: spacing.xs,
    },
    lineLabel: { ...typography.label, color: colors.textMuted },
    lineValue: {
      ...typography.bodyStrong,
      color: colors.text,
      flex: 1,
      textAlign: 'right',
    },
    notes: { ...typography.body, color: colors.textSecondary },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 44,
      gap: spacing.md,
    },
    switchLabel: { ...typography.body, color: colors.text, flex: 1 },
    groupLabel: { ...typography.label, color: colors.textSecondary },
    chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    actionsRow: { flexDirection: 'row', gap: spacing.md },
    actionFlex: { flex: 1 },
  });
