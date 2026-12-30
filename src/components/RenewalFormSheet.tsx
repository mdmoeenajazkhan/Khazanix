import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { Button } from './Button';
import { Chip, SegmentedControl } from './Chip';
import { AmountField, DateField, TextField } from './Fields';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';
import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { RecurringRenewal, RenewalFrequency, Visibility } from '../types/domain';
import {
  formatCurrency,
  frequencyLabel,
  monthlyReserveForRenewal,
  todayIsoDate,
} from '../utils/finance';
import { dateInputError, formatAmountInput, parseAmountInput } from '../utils/input';

const FREQUENCIES: RenewalFrequency[] = ['monthly', 'quarterly', 'half_yearly', 'annual'];

/**
 * Shared Add/Edit renewal sheet (UI-4, DESIGN §5.6). Frequency choice shows
 * the live monthly set-aside so the sinking-fund cost is never a surprise.
 */
export function RenewalFormSheet({
  visible,
  editing,
  onClose,
}: {
  visible: boolean;
  editing: RecurringRenewal | null;
  onClose: () => void;
}) {
  const { accounts, categories, prefs, currencySymbol, currencyCode, createRenewal, updateRenewal } =
    useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const toast = useToast();

  // Parents remount this sheet (key) per open/target, so state initialises
  // from `editing` directly — no reset effect.
  const [title, setTitle] = useState(editing?.title ?? '');
  const [amount, setAmount] = useState(
    editing ? formatAmountInput(String(editing.amount)) : ''
  );
  const [frequency, setFrequency] = useState<RenewalFrequency>(editing?.frequency ?? 'annual');
  const [dueDate, setDueDate] = useState(editing?.next_due_date ?? todayIsoDate());
  const [categoryId, setCategoryId] = useState<string | null>(editing?.category_id ?? null);
  const [accountId, setAccountId] = useState<string | null>(
    editing ? editing.account_id : (prefs.last_used_account_id ?? accounts[0]?.id ?? null)
  );
  const [provider, setProvider] = useState(editing?.provider ?? '');
  const [policy, setPolicy] = useState(editing?.policy_number ?? '');
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [autoDebit, setAutoDebit] = useState(editing?.auto_debit === 1);
  const [reminders, setReminders] = useState(editing?.reminders_enabled !== 0);
  const [visibility, setVisibility] = useState<Visibility>(editing?.visibility ?? 'shared');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  const roots = useMemo(
    () => categories.filter((c) => c.kind === 'expense' && c.parent_id === null),
    [categories]
  );
  const effectiveCategoryId = categoryId ?? roots[0]?.id ?? null;

  const parsedAmount = parseAmountInput(amount);
  const amountValid = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const titleError = touched && !title.trim() ? 'Give this renewal a name.' : null;
  const amountError = touched && !amountValid ? 'Enter an amount above zero.' : null;
  const dateError = touched ? dateInputError(dueDate) : null;
  const categoryError = touched && !effectiveCategoryId ? 'Choose a category.' : null;
  const liveReserve = amountValid
    ? monthlyReserveForRenewal({ amount: parsedAmount, frequency })
    : 0;

  const save = async () => {
    setTouched(true);
    if (!title.trim() || !amountValid || !effectiveCategoryId || dateInputError(dueDate)) return;
    setSaving(true);
    try {
      const fields = {
        title: title.trim(),
        category_id: effectiveCategoryId,
        account_id: accountId,
        amount: parsedAmount,
        frequency,
        next_due_date: dueDate,
        auto_debit: autoDebit,
        provider: provider.trim() || null,
        policy_number: policy.trim() || null,
        notes: notes.trim() || null,
        reminders_enabled: reminders,
        visibility,
      };
      if (editing) {
        await updateRenewal({ id: editing.id, ...fields });
        toast.showToast({ message: 'Renewal updated' });
      } else {
        await createRenewal({ created_by: prefs.active_member_id, ...fields });
        toast.showToast({ message: 'Renewal added' });
      }
      onClose();
    } catch (err) {
      toast.showToast({ message: err instanceof Error ? err.message : 'Could not save this renewal.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      title={editing ? 'Edit renewal' : 'Add renewal'}
      onClose={onClose}
      footer={
        <Button
          label={editing ? 'Save changes' : 'Add renewal'}
          onPress={save}
          loading={saving}
          accessibilityLabel={editing ? 'Save renewal changes' : 'Add renewal'}
        />
      }
    >
      <TextField
        label="Name"
        value={title}
        onChangeText={setTitle}
        placeholder="e.g. Health insurance"
        error={titleError}
      />
      <AmountField
        label="Amount"
        value={amount}
        onChangeText={setAmount}
        currencySymbol={currencySymbol}
        error={amountError}
      />
      <Text style={styles.label}>How often</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {FREQUENCIES.map((freq) => (
          <Chip
            key={freq}
            label={frequencyLabel(freq)}
            selected={frequency === freq}
            accessibilityLabel={`Renews ${frequencyLabel(freq).toLowerCase()}`}
            onPress={() => setFrequency(freq)}
          />
        ))}
      </ScrollView>
      <Text style={styles.reserveHint} accessibilityLiveRegion="polite">
        {amountValid
          ? `Set aside ${formatCurrency(liveReserve, currencySymbol, currencyCode)}/mo for this.`
          : 'Enter an amount to see the monthly set-aside.'}
      </Text>
      <DateField label="Next due date" value={dueDate} onChangeText={setDueDate} showError={touched} />
      {dateError ? <Text style={styles.error}>{dateError}</Text> : null}
      <Text style={styles.label}>Category</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {roots.map((cat) => (
          <Chip
            key={cat.id}
            label={cat.name}
            selected={effectiveCategoryId === cat.id}
            accessibilityLabel={`Category ${cat.name}`}
            onPress={() => setCategoryId(cat.id)}
          />
        ))}
      </ScrollView>
      {categoryError ? <Text style={styles.error}>{categoryError}</Text> : null}
      {accounts.length > 0 ? (
        <>
          <Text style={styles.label}>Paid from</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            <Chip
              label="Not set"
              selected={accountId === null}
              accessibilityLabel="No account set"
              onPress={() => setAccountId(null)}
            />
            {accounts.map((acc) => (
              <Chip
                key={acc.id}
                label={acc.name}
                selected={accountId === acc.id}
                accessibilityLabel={`Paid from ${acc.name}`}
                onPress={() => setAccountId(acc.id)}
              />
            ))}
          </ScrollView>
        </>
      ) : null}
      <TextField label="Provider (optional)" value={provider} onChangeText={setProvider} placeholder="e.g. HDFC Ergo" />
      <TextField label="Policy / reference (optional)" value={policy} onChangeText={setPolicy} autoCapitalize="characters" />
      <TextField label="Notes (optional)" value={notes} onChangeText={setNotes} multiline />
      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>Auto-debit from account</Text>
        <Switch
          value={autoDebit}
          onValueChange={setAutoDebit}
          accessibilityLabel="Auto-debit from account"
          trackColor={{ true: colors.primary }}
        />
      </View>
      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>Remind me before this is due</Text>
        <Switch
          value={reminders}
          onValueChange={setReminders}
          accessibilityLabel="Remind me before this renewal is due"
          trackColor={{ true: colors.primary }}
        />
      </View>
      <Text style={styles.reserveHint}>
        Reminders are scheduled on this phone only (30, 7 and 1 day before). Turn them on in
        Settings → Renewal reminders.
      </Text>
      <Text style={styles.label}>Who can see this</Text>
      <SegmentedControl
        accessibilityLabel="Renewal visibility"
        options={[
          { key: 'shared', label: 'Shared' },
          { key: 'private', label: 'Private' },
        ]}
        value={visibility}
        onChange={setVisibility}
      />
      <Text style={styles.reserveHint}>
        Private renewals show only in your own view on this device.
      </Text>
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    label: { ...typography.label, color: colors.textSecondary },
    chipRow: { gap: spacing.sm, paddingVertical: spacing.xs },
    reserveHint: { ...typography.caption, color: colors.textMuted },
    error: { ...typography.caption, color: colors.expense },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 44,
      gap: spacing.md,
    },
    switchLabel: { ...typography.body, color: colors.text, flex: 1 },
  });
