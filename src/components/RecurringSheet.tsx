import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useThemedStyles } from '../context/ThemeContext';
import type { RecurringTemplate, TemplateFrequency, TransactionType, Visibility } from '../types/domain';
import { filterByScope, formatCurrency, getCategoryDisplayName, todayIsoDate } from '../utils/finance';
import { dateInputError, formatAmountInput, parseAmountInput } from '../utils/input';
import { dueTemplates, normalizeTags } from '../utils/ledger';
import { showMessage } from '../utils/alerts';
import { Button } from './Button';
import { Chip, SegmentedControl } from './Chip';
import { AmountField, DateField, TextField } from './Fields';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';

/** Recurring templates (#20): due drafts need Confirm — never silent posting. */
export function RecurringSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const data = useAppData();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();
  const [editing, setEditing] = useState<RecurringTemplate | 'new' | null>(null);
  const scoped = useMemo(() => filterByScope(data.templates, data.scope), [data.templates, data.scope]);
  const due = useMemo(() => dueTemplates(data.templates, data.scope, todayIsoDate()), [data.templates, data.scope]);
  const categoryMap = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);
  const fmt = (n: number) => formatCurrency(n, data.currencySymbol, data.currencyCode);
  if (!visible) return null;
  if (editing) {
    return <TemplateForm template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />;
  }
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); showToast({ message: msg }); }
    catch (e) { showMessage('Could not update', e instanceof Error ? e.message : 'Try again.'); }
  };
  return (
    <BottomSheet visible title="Recurring entries" onClose={onClose}
      footer={<Button label="Add recurring entry" disabled={!data.canWriteActive} onPress={() => setEditing('new')} />}>
      <Text style={styles.hint}>Rent, SIP, salary… When one is due, Khazanix asks you to confirm. Nothing is added on its own.</Text>
      {due.length > 0 ? <Text style={styles.group}>Due to confirm</Text> : null}
      {due.map((t) => (
        <View key={t.id} style={styles.card}>
          <Text style={styles.title}>{t.title} · {fmt(t.amount)}</Text>
          <Text style={styles.meta}>Due {t.next_due_date} · {getCategoryDisplayName(t.category_id, categoryMap)}</Text>
          <View style={styles.row}>
            <Button label="Confirm" disabled={!data.canWriteActive} onPress={() => void act(() => data.confirmTemplate(t.id), 'Entry added.')} />
            <Button label="Skip this time" variant="secondary" disabled={!data.canWriteActive} onPress={() => void act(() => data.skipTemplate(t.id), 'Skipped. Next date set.')} />
            <Button label="Edit" variant="ghost" onPress={() => setEditing(t)} />
          </View>
        </View>
      ))}
      <Text style={styles.group}>All recurring entries</Text>
      {scoped.length === 0 ? <Text style={styles.hint}>None yet. Add rent, a SIP, or salary.</Text> : null}
      {scoped.map((t) => (
        <View key={t.id} style={styles.card}>
          <Text style={styles.title}>{t.title} · {fmt(t.amount)}</Text>
          <Text style={styles.meta}>{t.frequency === 'weekly' ? 'Weekly' : 'Monthly'} · next {t.next_due_date}
            {t.tags.length ? ` · ${t.tags.map((x) => `#${x}`).join(' ')}` : ''}</Text>
          <View style={styles.row}>
            <Button label="Edit" variant="secondary" onPress={() => setEditing(t)} />
            <Button label="Delete" variant="ghost" disabled={!data.canWriteActive}
              onPress={() => void act(async () => {
                await data.deleteTemplate(t.id);
                showToast({ message: 'Recurring entry deleted.', actionLabel: 'Undo', onAction: () => void data.restoreTemplate(t.id) });
              }, 'Deleted.')} />
          </View>
        </View>
      ))}
      {!data.canWriteActive ? <Text style={styles.hint}>Viewers can look, but cannot confirm or change recurring entries.</Text> : null}
    </BottomSheet>
  );
}

function TemplateForm({ template, onClose }: { template: RecurringTemplate | null; onClose: () => void }) {
  const data = useAppData();
  const styles = useThemedStyles(createStyles);
  const [type, setType] = useState<TransactionType>(template?.type ?? 'expense');
  const [title, setTitle] = useState(template?.title ?? '');
  const [amount, setAmount] = useState(template ? formatAmountInput(String(template.amount)) : '');
  const [accountId, setAccountId] = useState(template?.account_id ?? data.accounts[0]?.id ?? '');
  const [categoryId, setCategoryId] = useState(template?.category_id ?? '');
  const [frequency, setFrequency] = useState<TemplateFrequency>(template?.frequency ?? 'monthly');
  const [nextDue, setNextDue] = useState(template?.next_due_date ?? todayIsoDate());
  const [tags, setTags] = useState((template?.tags ?? []).join(' '));
  const [visibility, setVisibility] = useState<Visibility>(template?.visibility ?? 'shared');
  const [submitted, setSubmitted] = useState(false);
  const cats = data.categories.filter((c) => c.kind === type);
  const parsed = parseAmountInput(amount);
  const save = async () => {
    setSubmitted(true);
    if (!title.trim() || !(parsed > 0) || !accountId || !categoryId || dateInputError(nextDue)) return;
    const input = {
      account_id: accountId, category_id: categoryId, type, amount: parsed, title: title.trim(),
      notes: template?.notes ?? null, tags: normalizeTags(tags), frequency, next_due_date: nextDue.trim(),
      created_by: template?.created_by ?? data.activeMember?.id ?? data.prefs.active_member_id, visibility,
    };
    try {
      if (template) await data.updateTemplate(template.id, input);
      else await data.createTemplate(input);
      onClose();
    } catch (e) { showMessage('Save failed', e instanceof Error ? e.message : 'Try again.'); }
  };
  return (
    <BottomSheet visible title={template ? 'Edit recurring entry' : 'Add recurring entry'} onClose={onClose}
      footer={<Button label="Save" disabled={!data.canWriteActive} onPress={() => void save()} />}>
      <SegmentedControl<TransactionType> accessibilityLabel="Type" value={type}
        onChange={(n) => { setType(n); setCategoryId(''); }}
        options={[{ key: 'expense', label: 'Expense' }, { key: 'income', label: 'Income' }]} />
      <TextField label="Name" value={title} onChangeText={setTitle} placeholder="e.g., Monthly SIP"
        error={submitted && !title.trim() ? 'Give it a name.' : null} />
      <AmountField label="Amount" value={amount} onChangeText={setAmount} currencySymbol={data.currencySymbol}
        error={submitted && !(parsed > 0) ? 'Enter an amount greater than 0.' : null} />
      <Text style={styles.group}>Category</Text>
      <View style={styles.row}>{cats.map((c) => (
        <Chip key={c.id} label={c.name} selected={c.id === categoryId} onPress={() => setCategoryId(c.id)} />))}
      </View>
      {submitted && !categoryId ? <Text style={styles.error}>Pick a category.</Text> : null}
      <Text style={styles.group}>Account</Text>
      <View style={styles.row}>{data.accounts.map((a) => (
        <Chip key={a.id} label={a.name} selected={a.id === accountId} onPress={() => setAccountId(a.id)} />))}
      </View>
      <Text style={styles.group}>How often</Text>
      <SegmentedControl<TemplateFrequency> accessibilityLabel="Frequency" value={frequency} onChange={setFrequency}
        options={[{ key: 'weekly', label: 'Weekly' }, { key: 'monthly', label: 'Monthly' }]} />
      <DateField label="Next due date" value={nextDue} onChangeText={setNextDue} showError={submitted} />
      <TextField label="Tags (optional)" value={tags} onChangeText={setTags} placeholder="e.g., investing family" autoCapitalize="none" />
      <Text style={styles.group}>Visibility</Text>
      <SegmentedControl<Visibility> accessibilityLabel="Visibility" value={visibility} onChange={setVisibility}
        options={[{ key: 'shared', label: 'Shared' }, { key: 'private', label: 'Private' }]} />
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  group: { ...typography.label, color: colors.textSecondary, marginTop: spacing.sm },
  hint: { ...typography.caption, color: colors.textMuted },
  error: { ...typography.caption, color: colors.expense },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, gap: spacing.xs, backgroundColor: colors.card },
  title: { ...typography.body, color: colors.text, fontWeight: '600' },
  meta: { ...typography.caption, color: colors.textMuted },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
});
