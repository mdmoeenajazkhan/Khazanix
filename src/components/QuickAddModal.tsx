import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useThemedStyles } from '../context/ThemeContext';
import type { MemberKey, TransactionType, Visibility } from '../types/domain';
import { showMessage } from '../utils/alerts';
import { getCategoryDisplayName, todayIsoDate } from '../utils/finance';
import { dateInputError, parseAmountInput } from '../utils/input';
import { Button } from './Button';
import { Chip, SegmentedControl } from './Chip';
import { AmountField, DateField, TextField } from './Fields';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';

interface QuickAddModalProps {
  visible: boolean;
  onClose: () => void;
}

export function QuickAddModal({ visible, onClose }: QuickAddModalProps) {
  if (!visible) return null;
  return <QuickAddForm onClose={onClose} />;
}

function QuickAddForm({ onClose }: { onClose: () => void }) {
  const {
    accounts,
    categories,
    transactions,
    prefs,
    getMemberLabel,
    currencySymbol,
    createTransaction,
  } = useAppData();
  const { showToast } = useToast();
  const styles = useThemedStyles(createStyles);

  const defaultAccountId =
    accounts.find((a) => a.id === prefs.last_used_account_id)?.id ?? accounts[0]?.id ?? '';

  const [type, setType] = useState<TransactionType>('expense');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState(defaultAccountId);
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [occurredAt, setOccurredAt] = useState(() => todayIsoDate());
  const [tripTag, setTripTag] = useState('');
  const [notes, setNotes] = useState('');
  const [memberKey, setMemberKey] = useState<MemberKey>(prefs.active_member_key);
  const [visibility, setVisibility] = useState<Visibility>('shared');
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const selectableCategories = useMemo(() => {
    const filtered = categories.filter((c) => c.kind === type);
    const leaves = filtered.filter((c) => c.parent_id !== null);
    const list = leaves.length > 0 ? leaves : filtered;
    return list.sort((a, b) =>
      getCategoryDisplayName(a.id, categoryMap).localeCompare(
        getCategoryDisplayName(b.id, categoryMap)
      )
    );
  }, [categories, type, categoryMap]);

  const categoryId = selectableCategories.some((c) => c.id === selectedCategoryId)
    ? selectedCategoryId
    : selectableCategories[0]?.id ?? '';

  const existingTripTags = useMemo(() => {
    const set = new Set<string>();
    for (const tx of transactions) {
      if (tx.trip_tag) set.add(tx.trip_tag);
    }
    return Array.from(set).slice(0, 6);
  }, [transactions]);

  const parsedAmount = parseAmountInput(amount);
  const titleError = submitted && !title.trim() ? 'Enter a short description.' : null;
  const amountError =
    submitted && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)
      ? 'Enter an amount greater than 0.'
      : null;
  const selectionError =
    submitted && (!accountId || !categoryId) ? 'Select both an account and a category.' : null;

  const handleSave = async () => {
    setSubmitted(true);
    if (
      !title.trim() ||
      !Number.isFinite(parsedAmount) ||
      parsedAmount <= 0 ||
      !accountId ||
      !categoryId ||
      dateInputError(occurredAt)
    ) {
      return;
    }
    try {
      setSaving(true);
      await createTransaction({
        title: title.trim(),
        amount: parsedAmount,
        type,
        account_id: accountId,
        category_id: categoryId,
        occurred_at: occurredAt.trim(),
        trip_tag: tripTag.trim() || null,
        notes: notes.trim() || null,
        created_by: memberKey,
        visibility,
      });
      onClose();
      showToast({ message: `${type === 'income' ? 'Income' : 'Expense'} saved.` });
    } catch (err) {
      showMessage('Save failed', err instanceof Error ? err.message : 'Unable to save entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet visible title="Quick Add Transaction" onClose={onClose}>
      <SegmentedControl<TransactionType>
        accessibilityLabel="Entry type"
        value={type}
        onChange={setType}
        options={[
          { key: 'expense', label: 'Expense' },
          { key: 'income', label: 'Income' },
        ]}
      />
      <AmountField
        label="Amount"
        value={amount}
        onChangeText={setAmount}
        currencySymbol={currencySymbol}
        error={amountError}
      />
      <TextField
        label="Description"
        value={title}
        onChangeText={setTitle}
        placeholder="e.g., Fuel refill, Groceries, Goa Flight"
        error={titleError}
      />
      <Text style={styles.groupLabel}>Account (remembers last used)</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {accounts.map((acc) => (
          <Chip
            key={acc.id}
            label={acc.name}
            selected={acc.id === accountId}
            onPress={() => setAccountId(acc.id)}
          />
        ))}
      </ScrollView>
      <Text style={styles.groupLabel}>Category</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {selectableCategories.map((cat) => (
          <Chip
            key={cat.id}
            label={getCategoryDisplayName(cat.id, categoryMap)}
            selected={cat.id === categoryId}
            onPress={() => setSelectedCategoryId(cat.id)}
          />
        ))}
      </ScrollView>
      {selectionError ? <Text style={styles.error}>{selectionError}</Text> : null}
      <Text style={styles.groupLabel}>Member</Text>
      <SegmentedControl<MemberKey>
        accessibilityLabel="Member"
        value={memberKey}
        onChange={setMemberKey}
        options={[
          { key: 'me', label: getMemberLabel('me') },
          { key: 'spouse', label: getMemberLabel('spouse') },
        ]}
      />
      <Text style={styles.groupLabel}>Visibility</Text>
      <SegmentedControl<Visibility>
        accessibilityLabel="Visibility"
        value={visibility}
        onChange={setVisibility}
        options={[
          { key: 'shared', label: 'Shared' },
          { key: 'private', label: 'Private' },
        ]}
      />
      <DateField label="Date" value={occurredAt} onChangeText={setOccurredAt} showError={submitted} />
      <TextField
        label="Trip / Event Tag (optional)"
        value={tripTag}
        onChangeText={setTripTag}
        placeholder="e.g., Goa Trip 2026"
      />
      {existingTripTags.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {existingTripTags.map((tag) => (
            <Chip
              key={tag}
              label={`#${tag}`}
              selected={tripTag === tag}
              onPress={() => setTripTag(tag)}
            />
          ))}
        </ScrollView>
      ) : null}
      <TextField
        label="Notes (optional)"
        value={notes}
        onChangeText={setNotes}
        placeholder="Invoice ref, split details, or reminder..."
        multiline
      />
      <Button
        label={saving ? 'Saving...' : 'Save Transaction'}
        loading={saving}
        onPress={() => void handleSave()}
      />
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    groupLabel: { ...typography.label, color: colors.textSecondary },
    chipsRow: { gap: spacing.sm, paddingVertical: spacing.xs },
    error: { ...typography.caption, color: colors.expense },
  });
