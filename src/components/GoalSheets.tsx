import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import { Button } from './Button';
import { Chip, SegmentedControl } from './Chip';
import { AmountField, DateField, TextField } from './Fields';
import { ListRow, MoneyText, ProgressBar } from './ListRow';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';
import { EmptyState } from './UiPrimitives';
import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { SavingsGoal, WealthCategory, WealthItem, WealthKind } from '../types/domain';
import { formatCurrency, formatShortDate, todayIsoDate } from '../utils/finance';
import {
  GOAL_ICONS, WEALTH_CATEGORY_LABELS, computeNetWorth, fyLabel, fyStartYearOf,
  fySummaryCsv, fySummaryText, fyTaxSummary, goalProgressList, goalsMonthlyNeeded,
  snapshotDelta, snapshotsForScope, stalenessLabel, type GoalProgress,
} from '../utils/goals';
import { dateInputError, formatAmountInput, isValidCalendarDate, parseAmountInput } from '../utils/input';

/**
 * Goals, net worth and FY summary sheets (#22). Home card + sheets, no
 * new tab: the 5-tab structure stays. Household items live in Combined
 * scope; personal items only in that member's scope (like budgets).
 */

export function GoalProgressRow({ progress, onPress }: { progress: GoalProgress; onPress?: () => void }) {
  const { currencySymbol, currencyCode } = useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const fmt = (v: number) => formatCurrency(v, currencySymbol, currencyCode);
  const { goal } = progress;
  const body = (
    <View style={styles.progressWrap}>
      <View style={styles.progressHeader}>
        <Ionicons
          name={(goal.icon || 'flag-outline') as keyof typeof Ionicons.glyphMap}
          size={18} color={colors.primary}
        />
        <Text style={styles.progressName}>{goal.name}</Text>
        <Text style={styles.progressAmount}>{fmt(progress.saved)} of {fmt(goal.target_amount)}</Text>
      </View>
      <ProgressBar
        fraction={Math.min(1, progress.fraction)}
        color={progress.status === 'behind' || progress.status === 'past_date' ? colors.warning : colors.primary}
        accessibilityLabel={`${goal.name}: saved ${fmt(progress.saved)} of ${fmt(goal.target_amount)}. ${progress.paceLabel}`}
      />
      <Text style={styles.progressMeta}>
        {progress.remaining > 0 ? `${fmt(progress.remaining)} to go · ` : ''}
        {progress.monthlyNeeded !== null && progress.remaining > 0
          ? `${fmt(progress.monthlyNeeded)}/month needed · `
          : ''}
        {goal.target_date ? `by ${formatShortDate(goal.target_date)} · ` : ''}
        {progress.paceLabel}
      </Text>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${goal.name} goal. Open.`}
      onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>
      {body}
    </Pressable>
  );
}

export function GoalsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const data = useAppData();
  const { goals, contributions, scope, activeMember, canWriteActive, canChangeScoped, prefs,
    currencySymbol, currencyCode, getMemberLabel } = data;
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const actorId = activeMember?.id ?? prefs.active_member_id;
  const memberId = scope === 'combined' ? null : scope;
  const canChange = canChangeScoped(memberId);
  const rows = useMemo(() => goalProgressList(goals, contributions, scope), [goals, contributions, scope]);
  const fmt = (v: number) => formatCurrency(v, currencySymbol, currencyCode);

  const [editing, setEditing] = useState<SavingsGoal | null>(null);
  const [adding, setAdding] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string>('flag-outline');
  const [amount, setAmount] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [contribAmount, setContribAmount] = useState('');
  const [contribDate, setContribDate] = useState(todayIsoDate());
  const [contribNote, setContribNote] = useState('');

  const selected = rows.find((r) => r.goal.id === selectedId) ?? null;
  const parsed = parseAmountInput(amount);
  const amountValid = Number.isFinite(parsed) && parsed > 0;
  const dateValid = targetDate.trim() === '' || isValidCalendarDate(targetDate.trim());
  const formOpen = adding || editing !== null;

  const openAdd = () => { setEditing(null); setName(''); setIcon('flag-outline'); setAmount(''); setTargetDate(''); setTouched(false); setAdding(true); };
  const openEdit = (g: SavingsGoal) => {
    setAdding(false); setEditing(g); setName(g.name); setIcon(g.icon);
    setAmount(formatAmountInput(String(g.target_amount))); setTargetDate(g.target_date ?? ''); setTouched(false);
  };
  const closeForm = () => { setAdding(false); setEditing(null); };

  const save = async () => {
    setTouched(true);
    if (!name.trim() || !amountValid || !dateValid) return;
    setSaving(true);
    try {
      const input = {
        name, icon, target_amount: parsed,
        target_date: targetDate.trim() || null, member_id: memberId, created_by: actorId,
      };
      if (editing) { await data.updateGoal({ id: editing.id, ...input }); toast.showToast({ message: 'Goal updated' }); }
      else { await data.createGoal(input); toast.showToast({ message: 'Goal added' }); }
      closeForm();
    } catch (err) {
      toast.showToast({ message: err instanceof Error ? err.message : 'Could not save this goal.' });
    } finally { setSaving(false); }
  };

  const setStatus = async (g: SavingsGoal, status: SavingsGoal['status']) => {
    try {
      await data.updateGoal({
        id: g.id, name: g.name, icon: g.icon, target_amount: g.target_amount,
        target_date: g.target_date, member_id: g.member_id, notes: g.notes,
        created_by: actorId, status,
      });
      toast.showToast({ message: status === 'completed' ? 'Goal marked complete — well done.' : status === 'archived' ? 'Goal archived' : 'Goal reopened' });
    } catch (err) {
      toast.showToast({ message: err instanceof Error ? err.message : 'Could not update this goal.' });
    }
  };

  const removeGoal = async (g: SavingsGoal) => {
    try {
      await data.deleteGoal(g.id); closeForm(); setSelectedId(null);
      toast.showToast({ message: 'Goal removed', actionLabel: 'Undo', onAction: () => void data.restoreGoal(g.id) });
    } catch (err) {
      toast.showToast({ message: err instanceof Error ? err.message : 'Could not remove this goal.' });
    }
  };

  const addContribution = async () => {
    if (!selected) return;
    const value = parseAmountInput(contribAmount);
    if (!Number.isFinite(value) || value <= 0 || dateInputError(contribDate)) {
      toast.showToast({ message: 'Enter an amount above 0 and a real date.' });
      return;
    }
    try {
      await data.addContribution({
        goal_id: selected.goal.id, amount: value, occurred_at: contribDate,
        note: contribNote.trim() || null, created_by: actorId,
      });
      setContribAmount(''); setContribNote('');
      toast.showToast({ message: 'Contribution added' });
    } catch (err) {
      toast.showToast({ message: err instanceof Error ? err.message : 'Could not add this contribution.' });
    }
  };

  return (
    <BottomSheet visible={visible}
      title={scope === 'combined' ? 'Household goals' : `${getMemberLabel(scope)}'s goals`}
      onClose={onClose}>
      <Text style={styles.hint}>
        {scope === 'combined'
          ? 'Household goals count shared contributions. Switch to a member on Home for personal goals.'
          : 'Personal goals stay in this member’s view, including contributions.'}{' '}
        Contributions are added by hand — a ledger entry is never counted automatically, so nothing is double-counted.
      </Text>
      {rows.length === 0 ? (
        <EmptyState title="No goals yet" icon="flag-outline"
          description="Set a target — emergency fund, a trip, school fees — and Khazanix works out the monthly amount." />
      ) : rows.map((row) => (
        <GoalProgressRow key={row.goal.id} progress={row}
          onPress={() => setSelectedId(selectedId === row.goal.id ? null : row.goal.id)} />
      ))}
      {goalsMonthlyNeeded(rows) > 0 ? (
        <Text style={styles.totals}>
          Goals need {fmt(goalsMonthlyNeeded(rows))}/month in this view.
        </Text>
      ) : null}

      {selected ? (
        <View style={styles.form}>
          <Text style={styles.label}>{selected.goal.name} — contributions</Text>
          {selected.contributions.length === 0 ? (
            <Text style={styles.hint}>No contributions yet.</Text>
          ) : selected.contributions.map((c) => (
            <ListRow key={c.id}
              title={`${fmt(c.amount)} · ${formatShortDate(c.occurred_at)}`}
              subtitle={[c.note, getMemberLabel(c.created_by)].filter(Boolean).join(' · ')}
              trailing={canChange ? (
                <Button label="Remove" variant="ghost"
                  accessibilityLabel={`Remove contribution ${fmt(c.amount)}`}
                  onPress={() => void data.deleteContribution(c.id).then(() =>
                    toast.showToast({ message: 'Contribution removed', actionLabel: 'Undo',
                      onAction: () => void data.restoreContribution(c.id) }))} />
              ) : undefined}
            />
          ))}
          {canChange ? (
            <>
              <AmountField label="Add contribution" value={contribAmount} onChangeText={setContribAmount}
                currencySymbol={currencySymbol} />
              <DateField label="Date" value={contribDate} onChangeText={setContribDate} showError />
              <TextField label="Note (optional)" value={contribNote} onChangeText={setContribNote}
                placeholder="e.g. Monthly SIP moved aside" />
              <Button label="Add contribution" onPress={() => void addContribution()}
                accessibilityLabel="Add contribution to this goal" />
              <View style={styles.actionRow}>
                {selected.goal.status === 'active' ? (
                  <>
                    <Button label="Mark complete" variant="secondary"
                      onPress={() => void setStatus(selected.goal, 'completed')} />
                    <Button label="Archive" variant="ghost"
                      onPress={() => void setStatus(selected.goal, 'archived')} />
                  </>
                ) : (
                  <Button label="Reopen goal" variant="secondary"
                    onPress={() => void setStatus(selected.goal, 'active')} />
                )}
                <Button label="Edit goal" variant="ghost" onPress={() => openEdit(selected.goal)} />
              </View>
            </>
          ) : null}
        </View>
      ) : null}

      {!canChange ? (
        <Text style={styles.hint}>{!canWriteActive
          ? `${activeMember?.display_name ?? 'This member'} is a viewer and cannot change goals.`
          : `Only ${getMemberLabel(scope)} can change their personal goals.`}</Text>
      ) : formOpen ? (
        <View style={styles.form}>
          <Text style={styles.label}>{editing ? 'Edit goal' : 'New goal'}</Text>
          <TextField label="Name" value={name} onChangeText={setName} placeholder="e.g. Emergency fund"
            error={touched && !name.trim() ? 'Give the goal a name.' : null} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {GOAL_ICONS.map((i) => (
              <Chip key={i} label={i.replace('-outline', '').replaceAll('-', ' ')} selected={icon === i}
                accessibilityLabel={`Icon ${i}`} onPress={() => setIcon(i)} />
            ))}
          </ScrollView>
          <AmountField label="Target amount" value={amount} onChangeText={setAmount}
            currencySymbol={currencySymbol}
            error={touched && !amountValid ? 'Enter an amount above zero.' : null} />
          <TextField label="Target date (optional)" value={targetDate} onChangeText={setTargetDate}
            placeholder="YYYY-MM-DD" hint="Leave blank to save at your own pace."
            keyboardType="numbers-and-punctuation" autoCapitalize="none"
            error={touched && !dateValid ? 'Use a real date as YYYY-MM-DD, or leave blank.' : null} />
          <Button label={editing ? 'Save changes' : 'Add goal'} onPress={() => void save()} loading={saving} />
          <Button label="Cancel" variant="ghost" onPress={closeForm} />
          {editing ? (
            <Button label="Remove goal" variant="danger" onPress={() => void removeGoal(editing)} />
          ) : null}
        </View>
      ) : (
        <Button label="Add a goal" onPress={openAdd} accessibilityLabel="Add a goal" />
      )}
    </BottomSheet>
  );
}

const ASSET_CATEGORIES: WealthCategory[] = ['fd', 'ppf_epf', 'mutual_funds', 'stocks', 'gold', 'property', 'other_asset'];
const LIABILITY_CATEGORIES: WealthCategory[] = ['home_loan', 'car_loan', 'personal_loan', 'card_due', 'other_liability'];

export function NetWorthSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const data = useAppData();
  const { accounts, transactions, wealthItems, netWorthSnapshots, scope, activeMember,
    canWriteActive, canChangeScoped, prefs, currencySymbol, currencyCode, getMemberLabel } = data;
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const actorId = activeMember?.id ?? prefs.active_member_id;
  const memberId = scope === 'combined' ? null : scope;
  const canChange = canChangeScoped(memberId);
  const summary = useMemo(
    () => computeNetWorth(accounts, transactions, wealthItems, scope),
    [accounts, transactions, wealthItems, scope]);
  const history = useMemo(() => snapshotsForScope(netWorthSnapshots, scope), [netWorthSnapshots, scope]);
  const delta = useMemo(() => snapshotDelta(netWorthSnapshots, scope), [netWorthSnapshots, scope]);
  const fmt = (v: number) => formatCurrency(v, currencySymbol, currencyCode);

  const [editing, setEditing] = useState<WealthItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<WealthKind>('asset');
  const [category, setCategory] = useState<WealthCategory>('fd');
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [asOf, setAsOf] = useState(todayIsoDate());
  const [touched, setTouched] = useState(false);
  const parsed = parseAmountInput(value);
  const valueValid = Number.isFinite(parsed) && parsed >= 0;
  const formOpen = adding || editing !== null;
  const categories = kind === 'asset' ? ASSET_CATEGORIES : LIABILITY_CATEGORIES;

  const openAdd = () => { setEditing(null); setKind('asset'); setCategory('fd'); setName(''); setValue(''); setAsOf(todayIsoDate()); setTouched(false); setAdding(true); };
  const openEdit = (w: WealthItem) => {
    setAdding(false); setEditing(w); setKind(w.kind); setCategory(w.category);
    setName(w.name); setValue(formatAmountInput(String(w.value))); setAsOf(w.as_of_date); setTouched(false);
  };
  const closeForm = () => { setAdding(false); setEditing(null); };

  const save = async () => {
    setTouched(true);
    if (!name.trim() || !valueValid || dateInputError(asOf)) return;
    try {
      const input = { name, kind, category, member_id: memberId, value: parsed, as_of_date: asOf, created_by: actorId };
      if (editing) { await data.updateWealthItem(editing.id, input); toast.showToast({ message: 'Entry updated' }); }
      else { await data.createWealthItem(input); toast.showToast({ message: 'Entry added' }); }
      closeForm();
    } catch (err) {
      toast.showToast({ message: err instanceof Error ? err.message : 'Could not save this entry.' });
    }
  };

  const saveSnapshot = async () => {
    try {
      await data.saveNetWorthSnapshot({
        member_id: memberId, snapshot_date: todayIsoDate(),
        assets_total: summary.assets, liabilities_total: summary.liabilities,
        breakdown: summary.breakdown, created_by: actorId,
      });
      toast.showToast({ message: 'Snapshot saved for today' });
    } catch (err) {
      toast.showToast({ message: err instanceof Error ? err.message : 'Could not save a snapshot.' });
    }
  };

  return (
    <BottomSheet visible={visible}
      title={scope === 'combined' ? 'Household net worth' : `${getMemberLabel(scope)}'s net worth`}
      onClose={onClose}>
      <Text style={styles.hint}>
        Account balances come from your entries in this view. Everything else is a manual
        value you typed, shown with the date you last checked it. No live prices, no broker
        or bank login.
      </Text>
      <View style={styles.reviewTotals}>
        <View style={styles.reviewStat}>
          <Text style={styles.statLabel}>What you own</Text>
          <MoneyText amount={summary.assets} currencySymbol={currencySymbol} />
        </View>
        <View style={styles.reviewStat}>
          <Text style={styles.statLabel}>What you owe</Text>
          <MoneyText amount={summary.liabilities} currencySymbol={currencySymbol} tone={summary.liabilities > 0 ? 'expense' : 'default'} />
        </View>
        <View style={styles.reviewStat}>
          <Text style={styles.statLabel}>Net worth</Text>
          <MoneyText amount={summary.netWorth} currencySymbol={currencySymbol} signed />
          {delta.delta !== null && delta.previous ? (
            <Text style={styles.statMeta}>
              {delta.delta >= 0 ? '+' : '−'}{fmt(Math.abs(delta.delta))} since {formatShortDate(delta.previous.snapshot_date)} snapshot
            </Text>
          ) : null}
        </View>
      </View>
      {summary.staleCount > 0 ? (
        <Text style={styles.hint}>
          {summary.staleCount} manual {summary.staleCount === 1 ? 'value has' : 'values have'} not been checked in over 3 months.
        </Text>
      ) : null}

      <Text style={styles.label}>Own</Text>
      {summary.assetLines.length === 0 ? <Text style={styles.hint}>Nothing yet.</Text> :
        summary.assetLines.map((l, i) => (
          <ListRow key={`a-${i}`} title={l.label} subtitle={l.detail}
            trailing={<MoneyText amount={l.amount} currencySymbol={currencySymbol} />} />
        ))}
      <Text style={styles.label}>Owe</Text>
      {summary.liabilityLines.length === 0 ? <Text style={styles.hint}>Nothing owed in this view.</Text> :
        summary.liabilityLines.map((l, i) => (
          <ListRow key={`l-${i}`} title={l.label} subtitle={l.detail}
            trailing={<MoneyText amount={l.amount} currencySymbol={currencySymbol} tone="expense" />} />
        ))}

      {summary.manualItems.length > 0 && canChange ? (
        <>
          <Text style={styles.label}>Manual entries — tap to update the value</Text>
          {summary.manualItems.map((w) => (
            <ListRow key={w.id} title={w.name}
              subtitle={`${WEALTH_CATEGORY_LABELS[w.category]} · ${stalenessLabel(w.as_of_date)}`}
              trailing={<MoneyText amount={w.value} currencySymbol={currencySymbol} />}
              onPress={() => openEdit(w)} accessibilityLabel={`Edit ${w.name}`} />
          ))}
        </>
      ) : null}

      {history.length > 0 ? (
        <>
          <Text style={styles.label}>Snapshots</Text>
          {[...history].reverse().slice(0, 8).map((r) => (
            <ListRow key={r.id} title={formatShortDate(r.snapshot_date)}
              subtitle={`Own ${fmt(r.assets_total)} · owe ${fmt(r.liabilities_total)}`}
              trailing={<MoneyText amount={r.net_worth} currencySymbol={currencySymbol} signed />} />
          ))}
        </>
      ) : (
        <Text style={styles.hint}>Save a snapshot to start a history you can compare against.</Text>
      )}

      {!canChange ? (
        <Text style={styles.hint}>{!canWriteActive
          ? `${activeMember?.display_name ?? 'This member'} is a viewer and cannot change net-worth entries.`
          : `Only ${getMemberLabel(scope)} can change their personal net-worth entries.`}</Text>
      ) : formOpen ? (
        <View style={styles.form}>
          <Text style={styles.label}>{editing ? 'Edit manual entry' : 'New manual entry'}</Text>
          <SegmentedControl
            options={[{ key: 'asset', label: 'I own this' }, { key: 'liability', label: 'I owe this' }]}
            value={kind}
            onChange={(k) => { setKind(k); setCategory(k === 'asset' ? 'fd' : 'home_loan'); }}
            accessibilityLabel="Own or owe"
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {categories.map((c) => (
              <Chip key={c} label={WEALTH_CATEGORY_LABELS[c]} selected={category === c}
                accessibilityLabel={WEALTH_CATEGORY_LABELS[c]} onPress={() => setCategory(c)} />
            ))}
          </ScrollView>
          <TextField label="Name" value={name} onChangeText={setName}
            placeholder={kind === 'asset' ? 'e.g. HDFC fixed deposit' : 'e.g. Home loan outstanding'}
            error={touched && !name.trim() ? 'Give this entry a name.' : null} />
          <AmountField label={kind === 'asset' ? 'Current value' : 'Amount still owed'}
            value={value} onChangeText={setValue} currencySymbol={currencySymbol}
            error={touched && !valueValid ? 'Enter a value of 0 or more.' : null} />
          <DateField label="Value as of" value={asOf} onChangeText={setAsOf} showError={touched} />
          <Button label={editing ? 'Save changes' : 'Add entry'} onPress={() => void save()} />
          <Button label="Cancel" variant="ghost" onPress={closeForm} />
          {editing ? (
            <Button label="Remove entry" variant="danger" onPress={() => void data.deleteWealthItem(editing.id).then(() => {
              closeForm();
              toast.showToast({ message: 'Entry removed', actionLabel: 'Undo',
                onAction: () => void data.restoreWealthItem(editing.id) });
            })} />
          ) : null}
        </View>
      ) : (
        <View style={styles.actionRow}>
          <Button label="Add manual entry" onPress={openAdd} accessibilityLabel="Add a manual net-worth entry" />
          <Button label="Save snapshot" variant="secondary" onPress={() => void saveSnapshot()}
            accessibilityLabel="Save today's net-worth snapshot" />
        </View>
      )}
    </BottomSheet>
  );
}

export function FySummarySheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { transactions, categories, scope, currencySymbol, currencyCode, getMemberLabel } = useAppData();
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const currentFy = fyStartYearOf(todayIsoDate());
  const [fy, setFy] = useState(currentFy);
  const summary = useMemo(
    () => fyTaxSummary(transactions, categories, scope, fy),
    [transactions, categories, scope, fy]);
  const fmt = (v: number) => formatCurrency(v, currencySymbol, currencyCode);

  const share = async (csv: boolean) => {
    try {
      await Share.share({ message: csv ? fySummaryCsv(summary) : fySummaryText(summary, fmt) });
    } catch {
      toast.showToast({ message: 'Sharing is not available here.' });
    }
  };

  return (
    <BottomSheet visible={visible} title={`Financial year summary · ${summary.label}`} onClose={onClose}
      footer={
        <View style={styles.actionRow}>
          <Button label="Share summary" onPress={() => void share(false)} accessibilityLabel="Share FY summary as text" />
          <Button label="Share CSV" variant="secondary" onPress={() => void share(true)} accessibilityLabel="Share FY summary as CSV" />
        </View>
      }>
      <View style={styles.chipRow}>
        {[currentFy - 1, currentFy].map((y) => (
          <Chip key={y} label={fyLabel(y)} selected={fy === y}
            accessibilityLabel={`Show ${fyLabel(y)}`} onPress={() => setFy(y)} />
        ))}
      </View>
      <Text style={styles.disclaimer}>{summary.disclaimer}</Text>
      <Text style={styles.hint}>
        {scope === 'combined' ? 'Combined household' : getMemberLabel(scope)} view · {summary.start} to {summary.end}.
        Private entries of other members are never included.
      </Text>
      {summary.sections.map((s) => (
        <View key={s.key} style={styles.form}>
          <ListRow title={s.label}
            subtitle={`${s.count} ${s.count === 1 ? 'entry' : 'entries'} counted`}
            trailing={<MoneyText amount={s.total} currencySymbol={currencySymbol} />} />
          <Text style={styles.hint}>{s.capNote}</Text>
          {s.entries.slice(0, 6).map((e, i) => (
            <Text key={i} style={styles.hint}>
              {formatShortDate(e.date)} · {e.title} · {fmt(e.amount)} · via {e.via}
            </Text>
          ))}
          {s.entries.length > 6 ? <Text style={styles.hint}>+{s.entries.length - 6} more in the shared summary.</Text> : null}
        </View>
      ))}
      <Text style={styles.hint}>{summary.mappingNote}</Text>
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    pressed: { opacity: 0.7 },
    hint: { ...typography.caption, color: colors.textMuted },
    disclaimer: { ...typography.bodyStrong, color: colors.warning },
    label: { ...typography.label, color: colors.textSecondary },
    totals: { ...typography.bodyStrong, color: colors.text },
    chipRow: { flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.xs, flexWrap: 'wrap' },
    form: { gap: spacing.md },
    actionRow: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
    progressWrap: { gap: 6, paddingVertical: spacing.xs, minHeight: 44, justifyContent: 'center' },
    progressHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    progressName: { ...typography.label, color: colors.text, flex: 1 },
    progressAmount: { ...typography.label, color: colors.text, fontVariant: ['tabular-nums'] },
    progressMeta: { ...typography.caption, color: colors.textMuted },
    reviewTotals: { flexDirection: 'row', gap: spacing.lg, flexWrap: 'wrap' },
    reviewStat: { gap: 2, minWidth: 96 },
    statLabel: { ...typography.caption, color: colors.textMuted, fontWeight: '600' },
    statMeta: { ...typography.caption, color: colors.textMuted },
  });
