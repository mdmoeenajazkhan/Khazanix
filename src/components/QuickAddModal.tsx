import { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { theme } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import type { MemberKey, TransactionType, Visibility } from '../types/domain';
import { showMessage } from '../utils/alerts';
import { getCategoryDisplayName, todayIsoDate } from '../utils/finance';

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

  const handleSave = async () => {
    const parsedAmount = Number(amount.replace(/,/g, '').trim());
    if (!title.trim()) {
      showMessage('Missing title', 'Please enter a short description for this entry.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      showMessage('Invalid amount', 'Please enter an amount greater than 0.');
      return;
    }
    if (!accountId || !categoryId) {
      showMessage('Missing selection', 'Please select both an account and category.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredAt.trim())) {
      showMessage('Invalid date', 'Please use YYYY-MM-DD format (e.g., 2026-12-28).');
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
    } catch (err) {
      showMessage('Save failed', err instanceof Error ? err.message : 'Unable to save entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.sheetTitle}>Quick Add Transaction</Text>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>Close</Text>
            </Pressable>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.form}
          >
            <View style={styles.segmented}>
              {(['expense', 'income'] as TransactionType[]).map((t) => {
                const active = type === t;
                return (
                  <Pressable
                    key={t}
                    onPress={() => setType(t)}
                    style={[
                      styles.segmentBtn,
                      active && {
                        backgroundColor: t === 'income' ? theme.colors.income : theme.colors.expense,
                      },
                    ]}
                  >
                    <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                      {t === 'income' ? 'Income' : 'Expense'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.label}>Amount ({currencySymbol})</Text>
            <TextInput
              style={[styles.input, styles.amountInput]}
              value={amount}
              onChangeText={setAmount}
              placeholder="0"
              placeholderTextColor={theme.colors.textMuted}
              keyboardType="decimal-pad"
            />

            <Text style={styles.label}>Description</Text>
            <TextInput
              style={styles.input}
              value={title}
              onChangeText={setTitle}
              placeholder="e.g., Fuel refill, Groceries, Goa Flight"
              placeholderTextColor={theme.colors.textMuted}
            />

            <Text style={styles.label}>Account (remembers last used)</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
              {accounts.map((acc) => {
                const active = acc.id === accountId;
                return (
                  <Pressable
                    key={acc.id}
                    onPress={() => setAccountId(acc.id)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {acc.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text style={styles.label}>Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
              {selectableCategories.map((cat) => {
                const active = cat.id === categoryId;
                return (
                  <Pressable
                    key={cat.id}
                    onPress={() => setSelectedCategoryId(cat.id)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {getCategoryDisplayName(cat.id, categoryMap)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.row}>
              <View style={styles.flex}>
                <Text style={styles.label}>Member</Text>
                <View style={styles.inlinePills}>
                  {(['me', 'spouse'] as MemberKey[]).map((key) => {
                    const active = memberKey === key;
                    return (
                      <Pressable
                        key={key}
                        onPress={() => setMemberKey(key)}
                        style={[styles.miniPill, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {getMemberLabel(key)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={styles.flex}>
                <Text style={styles.label}>Visibility</Text>
                <View style={styles.inlinePills}>
                  {(['shared', 'private'] as Visibility[]).map((v) => {
                    const active = visibility === v;
                    return (
                      <Pressable
                        key={v}
                        onPress={() => setVisibility(v)}
                        style={[styles.miniPill, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {v === 'shared' ? 'Shared' : 'Private'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>

            <Text style={styles.label}>Date (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.input}
              value={occurredAt}
              onChangeText={setOccurredAt}
              placeholder="2026-12-28"
              placeholderTextColor={theme.colors.textMuted}
              autoCapitalize="none"
            />

            <Text style={styles.label}>Trip / Event Tag (optional)</Text>
            <TextInput
              style={styles.input}
              value={tripTag}
              onChangeText={setTripTag}
              placeholder="e.g., Goa Trip 2026"
              placeholderTextColor={theme.colors.textMuted}
            />
            {existingTripTags.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                {existingTripTags.map((tag) => (
                  <Pressable
                    key={tag}
                    onPress={() => setTripTag(tag)}
                    style={[styles.chip, tripTag === tag && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, tripTag === tag && styles.chipTextActive]}>
                      #{tag}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}

            <Text style={styles.label}>Notes (optional)</Text>
            <TextInput
              style={[styles.input, styles.notesInput]}
              value={notes}
              onChangeText={setNotes}
              placeholder="Invoice ref, split details, or reminder..."
              placeholderTextColor={theme.colors.textMuted}
              multiline
            />

            <Pressable
              style={[styles.saveBtn, saving && styles.saveBtnDisabled]}
              disabled={saving}
              onPress={handleSave}
            >
              <Text style={styles.saveText}>{saving ? 'Saving...' : 'Save Transaction'}</Text>
            </Pressable>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
    maxHeight: '90%',
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  sheetTitle: {
    color: theme.colors.text,
    fontSize: theme.fontSize.lg,
    fontWeight: '700',
  },
  closeBtn: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 4,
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
  segmented: {
    flexDirection: 'row',
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.md,
    padding: 4,
    gap: 6,
    marginBottom: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: theme.radius.sm,
    alignItems: 'center',
  },
  segmentText: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.md,
    fontWeight: '600',
  },
  segmentTextActive: {
    color: theme.colors.black,
    fontWeight: '700',
  },
  label: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
    marginTop: 6,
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
  amountInput: {
    fontSize: theme.fontSize.xl,
    fontWeight: '700',
  },
  notesInput: {
    minHeight: 68,
    textAlignVertical: 'top',
  },
  chipsRow: {
    gap: theme.spacing.sm,
    paddingVertical: 4,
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
  row: {
    flexDirection: 'row',
    gap: theme.spacing.md,
  },
  flex: {
    flex: 1,
  },
  inlinePills: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 4,
  },
  miniPill: {
    flex: 1,
    backgroundColor: theme.colors.card,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.pill,
    paddingVertical: 8,
    alignItems: 'center',
  },
  saveBtn: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: theme.spacing.md,
  },
  saveBtnDisabled: {
    opacity: 0.6,
  },
  saveText: {
    color: theme.colors.background,
    fontSize: theme.fontSize.md,
    fontWeight: '700',
  },
});
