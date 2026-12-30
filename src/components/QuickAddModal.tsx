import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET, radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { Category, MemberId, Transaction, TransactionType, Visibility } from '../types/domain';
import { canWrite } from '../utils/members';
import { showMessage } from '../utils/alerts';
import {
  filterByScope,
  getCategoryDisplayName,
  recentFrequentCategoryIds,
  recentTitleSuggestions,
  resolveTransactionTitle,
  todayIsoDate,
} from '../utils/finance';
import { dateInputError, formatAmountInput, parseAmountInput } from '../utils/input';
import { applyCategoryRule, learnCategoryRule, parseBankMessage } from '../utils/capture';
import { allTags, normalizeTags, splitError } from '../utils/ledger';
import { Button } from './Button';
import { Chip, SegmentedControl } from './Chip';
import { AmountField, DateField, TextField } from './Fields';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';

interface QuickAddModalProps {
  visible: boolean;
  onClose: () => void;
  /** When set, the sheet edits this entry instead of creating one (UI-3). */
  editing?: Transaction | null;
}

export function QuickAddModal({ visible, onClose, editing = null }: QuickAddModalProps) {
  if (!visible) return null;
  return <QuickAddForm key={editing?.id ?? 'new'} onClose={onClose} editing={editing} />;
}

/**
 * Amount-first capture (DESIGN.md §5.4): amount → category → Save is the
 * whole path for a typical expense; everything else has a smart default or
 * lives under "More details". Title is optional (falls back to category).
 */
function QuickAddForm({ onClose, editing }: { onClose: () => void; editing: Transaction | null }) {
  const {
    accounts, categories, transactions, prefs, household, scope, members, activeMember,
    canWriteActive, getMemberLabel, currencySymbol,
    createTransaction, updateTransaction, deleteTransaction, updatePreferences,
  } = useAppData();
  const { colors } = useTheme();
  const { showToast } = useToast();
  const styles = useThemedStyles(createStyles);

  // Author defaults to the scoped member, else the active member; a viewer
  // can never be the author, so fall back to the first writable member.
  const writableMembers = members.filter((m) => canWrite(m.role));
  const preferredMember =
    editing?.created_by ?? (scope !== 'combined' ? scope : prefs.active_member_id);
  const initialMember: MemberId =
    writableMembers.find((m) => m.id === preferredMember)?.id ??
    writableMembers[0]?.id ??
    preferredMember;
  const defaultAccountId =
    editing?.account_id ??
    accounts.find((a) => a.id === prefs.last_used_account_id)?.id ??
    accounts[0]?.id ?? '';

  const [type, setType] = useState<TransactionType>(editing?.type ?? 'expense');
  const [title, setTitle] = useState(editing?.title ?? '');
  const [amount, setAmount] = useState(editing ? formatAmountInput(String(editing.amount)) : '');
  const [accountId, setAccountId] = useState(defaultAccountId);
  const [memberId, setMemberId] = useState<MemberId>(initialMember);
  const [visibility, setVisibility] = useState<Visibility>(editing?.visibility ?? 'shared');
  const [occurredAt, setOccurredAt] = useState(editing?.occurred_at ?? todayIsoDate());
  const [tripTag, setTripTag] = useState(editing?.trip_tag ?? '');
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [tagsText, setTagsText] = useState((editing?.tags ?? []).join(' '));
  const [splitOn, setSplitOn] = useState((editing?.split_lines?.length ?? 0) >= 2);
  const [splitLines, setSplitLines] = useState<{ category_id: string; amount: string }[]>(
    (editing?.split_lines ?? []).map((l) => ({ category_id: l.category_id, amount: formatAmountInput(String(l.amount)) }))
  );
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const [fromPaste, setFromPaste] = useState(false);
  const [moreOpen, setMoreOpen] = useState(
    Boolean(editing && (editing.trip_tag || editing.notes || (editing.tags?.length ?? 0) > 0 || (editing.split_lines?.length ?? 0) >= 2 || editing.occurred_at !== todayIsoDate()))
  );
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [expandedRootId, setExpandedRootId] = useState<string | null>(null);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const roots = useMemo(
    () => categories.filter((c) => c.kind === type && c.parent_id === null),
    [categories, type]
  );
  const childrenOf = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const c of categories) {
      if (c.parent_id) {
        const list = map.get(c.parent_id) ?? [];
        list.push(c);
        map.set(c.parent_id, list);
      }
    }
    return map;
  }, [categories]);
  const frequentIds = useMemo(
    () => recentFrequentCategoryIds(transactions, categories, type, memberId),
    [transactions, categories, type, memberId]
  );

  // Smart default: most recent/frequent category for this type, else none
  // (inline prompt on save) — never the alphabetical first (F1).
  const smartDefaultCategoryId =
    editing && editing.type === type ? editing.category_id : frequentIds[0] ?? '';
  const categoryId =
    selectedCategoryId !== null && categoryMap.get(selectedCategoryId)?.kind === type
      ? selectedCategoryId
      : smartDefaultCategoryId;
  const selectedCategory = categoryMap.get(categoryId);
  const effectiveExpandedRootId =
    expandedRootId ?? (editing ? (categoryMap.get(editing.category_id)?.parent_id ?? null) : null);

  const suggestions = useMemo(
    () => recentTitleSuggestions(transactions, memberId, title).filter((t) => t !== title.trim()),
    [transactions, memberId, title]
  );
  const existingTripTags = useMemo(() => {
    const set = new Set<string>();
    for (const tx of filterByScope(transactions, memberId)) if (tx.trip_tag) set.add(tx.trip_tag);
    return Array.from(set).slice(0, 6);
  }, [transactions, memberId]);

  const parsedAmount = parseAmountInput(amount);
  const amountError =
    submitted && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)
      ? 'Enter an amount greater than 0.' : null;
  const categoryError = submitted && !categoryId ? 'Pick a category.' : null;
  const accountError = submitted && !accountId ? 'Pick an account.' : null;

  const renderCategoryTile = (cat: Category, label?: string) => {
    const selected = cat.id === categoryId;
    const hasChildren = cat.parent_id === null && (childrenOf.get(cat.id) ?? []).length > 0;
    return (
      <Pressable
        key={cat.id}
        accessibilityRole="button"
        accessibilityLabel={`Category ${getCategoryDisplayName(cat.id, categoryMap)}`}
        accessibilityState={{ selected, expanded: hasChildren ? effectiveExpandedRootId === cat.id : undefined }}
        onPress={() => {
          if (hasChildren) {
            setExpandedRootId(effectiveExpandedRootId === cat.id ? '' : cat.id);
          } else {
            setSelectedCategoryId(cat.id);
          }
        }}
        style={({ pressed }) => [styles.catTile, selected && styles.catTileSelected, pressed && styles.pressed]}
      >
        <View style={[styles.catIcon, { backgroundColor: `${cat.color}22` }]}>
          <Ionicons name={(cat.icon as keyof typeof Ionicons.glyphMap) ?? 'pricetag-outline'} size={20} color={cat.color} />
        </View>
        <Text style={[styles.catLabel, selected && styles.catLabelSelected]} numberOfLines={2}>
          {label ?? cat.name}
        </Text>
        {hasChildren ? (
          <Ionicons name={effectiveExpandedRootId === cat.id ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textMuted} />
        ) : null}
      </Pressable>
    );
  };


  const handlePasteFill = () => {
    const parsed = parseBankMessage(pasteText);
    if (!parsed) {
      setPasteHint(
        'Could not read that message. Paste a bank/UPI debit or credit alert, or fill the entry in manually below.'
      );
      return;
    }
    setType(parsed.type);
    setAmount(formatAmountInput(String(parsed.amount)));
    setTitle(parsed.title);
    if (parsed.occurred_at) setOccurredAt(parsed.occurred_at);
    const matchedAccount = parsed.account_last4
      ? accounts.find((a) => a.last4 === parsed.account_last4)
      : undefined;
    if (matchedAccount) setAccountId(matchedAccount.id);
    const ruledCategory = applyCategoryRule(
      parsed.title,
      prefs.category_rules ?? [],
      categories,
      parsed.type
    );
    if (ruledCategory) setSelectedCategoryId(ruledCategory);
    setFromPaste(true);
    setPasteHint(
      `Filled from your message${matchedAccount ? ` · account ${matchedAccount.name}` : ''}. Check the details, pick a category if needed, then Save.`
    );
  };

  const parsedSplit = splitOn
    ? splitLines.map((l) => ({ category_id: l.category_id, amount: parseAmountInput(l.amount) }))
    : [];
  const splitErr = splitOn ? splitError(parsedAmount, parsedSplit) : null;
  const tagSuggestions = allTags(transactions, memberId).filter((x) => !normalizeTags(tagsText).includes(x)).slice(0, 6);
  const handleSave = async () => {
    setSubmitted(true);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || !accountId || (!splitOn && !categoryId) || dateInputError(occurredAt) || splitErr) {
      if (dateInputError(occurredAt) || splitErr) setMoreOpen(true);
      return;
    }
    const effectiveCategoryId = splitOn ? parsedSplit[0].category_id : categoryId;
    const finalTitle = resolveTransactionTitle(title, categoryMap.get(effectiveCategoryId)?.name ?? selectedCategory?.name ?? 'Entry');
    try {
      setSaving(true);
      if (editing) {
        const original = editing;
        await updateTransaction({
          id: editing.id, account_id: accountId, category_id: effectiveCategoryId, type,
          amount: parsedAmount, occurred_at: occurredAt.trim(), title: finalTitle,
          notes: notes.trim() || null, trip_tag: tripTag.trim() || null, visibility,
          tags: normalizeTags(tagsText), split_lines: parsedSplit,
        });
        onClose();
        showToast({
          message: 'Entry updated.', actionLabel: 'Undo',
          onAction: () => void updateTransaction({
            id: original.id, account_id: original.account_id, category_id: original.category_id,
            type: original.type, amount: original.amount, occurred_at: original.occurred_at,
            title: original.title, notes: original.notes, trip_tag: original.trip_tag,
            visibility: original.visibility,
          }),
        });
      } else {
        const created = await createTransaction({
          title: finalTitle, amount: parsedAmount, type, account_id: accountId,
          category_id: effectiveCategoryId, occurred_at: occurredAt.trim(),
          trip_tag: tripTag.trim() || null, notes: notes.trim() || null,
          created_by: memberId, visibility, tags: normalizeTags(tagsText), split_lines: parsedSplit,
        });
        if (fromPaste) {
          await updatePreferences({
            category_rules: learnCategoryRule(prefs.category_rules ?? [], finalTitle, effectiveCategoryId, household?.id),
          });
        }
        onClose();
        showToast({
          message: `${type === 'income' ? 'Income' : 'Expense'} saved.`, actionLabel: 'Undo',
          onAction: () => void deleteTransaction(created.id),
        });
      }
    } catch (err) {
      showMessage('Save failed', err instanceof Error ? err.message : 'Unable to save entry.');
    } finally {
      setSaving(false);
    }
  };

  const expandedRoot = effectiveExpandedRootId ? categoryMap.get(effectiveExpandedRootId) : undefined;
  const expandedChildren = effectiveExpandedRootId ? (childrenOf.get(effectiveExpandedRootId) ?? []) : [];

  return (
    <BottomSheet
      visible
      title={editing ? 'Edit entry' : 'Add entry'}
      onClose={onClose}
      footer={
        <Button
          label={saving ? 'Saving…' : editing ? 'Save changes' : 'Save'}
          loading={saving}
          disabled={!canWriteActive}
          accessibilityLabel={editing ? 'Save changes' : 'Save entry'}
          onPress={() => void handleSave()}
        />
      }
    >
      <SegmentedControl<TransactionType>
        accessibilityLabel="Entry type" value={type}
        onChange={(next) => { setType(next); setSelectedCategoryId(null); setExpandedRootId(null); }}
        options={[{ key: 'expense', label: 'Expense' }, { key: 'income', label: 'Income' }]}
      />
      {!editing ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Paste bank or UPI message"
            accessibilityState={{ expanded: pasteOpen }}
            onPress={() => setPasteOpen(!pasteOpen)}
            style={({ pressed }) => [styles.moreToggle, pressed && styles.pressed]}
          >
            <Text style={styles.moreLabel}>Paste bank/UPI message</Text>
            <Ionicons name={pasteOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSecondary} />
          </Pressable>
          {pasteOpen ? (
            <>
              <TextField
                label="Bank or UPI message"
                value={pasteText}
                onChangeText={setPasteText}
                placeholder="Paste the debit/credit message here…"
                hint="Read on this device only. Khazanix never reads your SMS inbox."
                multiline
                autoCapitalize="none"
              />
              <Button
                label="Fill from message"
                variant="secondary"
                disabled={!pasteText.trim()}
                accessibilityLabel="Fill entry from pasted message"
                onPress={handlePasteFill}
              />
              {pasteHint ? <Text style={styles.selectedHint}>{pasteHint}</Text> : null}
            </>
          ) : null}
        </>
      ) : null}
      <AmountField label="Amount" value={amount} onChangeText={setAmount}
        currencySymbol={currencySymbol} error={amountError} autoFocus={!editing} large />

      <Text style={styles.groupLabel}>Category</Text>
      {frequentIds.length > 0 ? (
        <>
          <Text style={styles.subLabel}>Recent & frequent</Text>
          <View style={styles.catGrid}>
            {frequentIds.map((id) => categoryMap.get(id))
              .filter((c): c is Category => Boolean(c))
              .map((cat) => renderCategoryTile(cat, getCategoryDisplayName(cat.id, categoryMap)))}
          </View>
        </>
      ) : null}
      <Text style={styles.subLabel}>All categories</Text>
      <View style={styles.catGrid}>{roots.map((root) => renderCategoryTile(root))}</View>
      {expandedRoot && expandedChildren.length > 0 ? (
        <>
          <Text style={styles.subLabel}>{expandedRoot.name}</Text>
          <View style={styles.catGrid}>
            {/* Root itself stays selectable as its General tile. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Category ${expandedRoot.name} general`}
              accessibilityState={{ selected: categoryId === expandedRoot.id }}
              onPress={() => setSelectedCategoryId(expandedRoot.id)}
              style={({ pressed }) => [styles.catTile, categoryId === expandedRoot.id && styles.catTileSelected, pressed && styles.pressed]}
            >
              <View style={[styles.catIcon, { backgroundColor: `${expandedRoot.color}22` }]}>
                <Ionicons name={(expandedRoot.icon as keyof typeof Ionicons.glyphMap) ?? 'pricetag-outline'} size={20} color={expandedRoot.color} />
              </View>
              <Text style={styles.catLabel} numberOfLines={2}>{expandedRoot.name} · General</Text>
            </Pressable>
            {expandedChildren.map((child) => renderCategoryTile(child))}
          </View>
        </>
      ) : null}
      {selectedCategory ? (
        <Text style={styles.selectedHint}>Selected: {getCategoryDisplayName(selectedCategory.id, categoryMap)}</Text>
      ) : null}
      {categoryError ? <Text style={styles.error}>{categoryError}</Text> : null}

      <TextField label="Description (optional)" value={title} onChangeText={setTitle}
        placeholder={selectedCategory ? `Defaults to “${selectedCategory.name}”` : 'e.g., Fuel refill'} />
      {suggestions.length > 0 ? (
        <View style={styles.chipsWrap}>
          {suggestions.map((suggestion) => (
            <Chip key={suggestion} label={suggestion} onPress={() => setTitle(suggestion)} />
          ))}
        </View>
      ) : null}

      <Text style={styles.groupLabel}>Account</Text>
      <View style={styles.chipsWrap}>
        {accounts.map((acc) => (
          <Chip key={acc.id} label={acc.name} selected={acc.id === accountId} onPress={() => setAccountId(acc.id)} />
        ))}
      </View>
      {accounts.length === 0 ? (
        <Text style={styles.selectedHint}>
          No accounts yet — add one in Settings → Household → Accounts first.
        </Text>
      ) : null}
      {accountError ? <Text style={styles.error}>{accountError}</Text> : null}

      <Text style={styles.groupLabel}>Added by</Text>
      <View style={styles.chipsWrap}>
        {writableMembers.map((member) => (
          <Chip
            key={member.id}
            label={
              member.member_label?.trim()
                ? `${member.display_name} · ${member.member_label.trim()}`
                : member.display_name
            }
            selected={member.id === memberId}
            accessibilityLabel={`Added by ${member.display_name}`}
            onPress={() => setMemberId(member.id)}
          />
        ))}
      </View>
      {!canWriteActive && activeMember ? (
        <Text style={styles.selectedHint}>
          {activeMember.display_name} is a viewer and cannot add or edit entries. Switch the
          active member in Settings → Members to make changes.
        </Text>
      ) : null}
      <Text style={styles.groupLabel}>Visibility</Text>
      <SegmentedControl<Visibility>
        accessibilityLabel="Visibility" value={visibility} onChange={setVisibility}
        options={[{ key: 'shared', label: 'Shared' }, { key: 'private', label: 'Private' }]}
      />
      {visibility === 'private' ? (
        <Text style={styles.selectedHint}>
          Private entries show only in {getMemberLabel(memberId)}&apos;s own view on this device.
        </Text>
      ) : null}

      <Pressable
        accessibilityRole="button" accessibilityLabel="More details"
        accessibilityState={{ expanded: moreOpen }}
        onPress={() => setMoreOpen(!moreOpen)}
        style={({ pressed }) => [styles.moreToggle, pressed && styles.pressed]}
      >
        <Text style={styles.moreLabel}>More details</Text>
        <Ionicons name={moreOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSecondary} />
      </Pressable>
      {moreOpen ? (
        <>
          <DateField label="Date" value={occurredAt} onChangeText={setOccurredAt} showError={submitted} />
          <TextField label="Trip / Event Tag (optional)" value={tripTag} onChangeText={setTripTag} placeholder="e.g., Goa Trip 2026" />
          {existingTripTags.length > 0 ? (
            <View style={styles.chipsWrap}>
              {existingTripTags.map((tag) => (
                <Chip key={tag} label={`#${tag}`} selected={tripTag === tag} onPress={() => setTripTag(tag)} />
              ))}
            </View>
          ) : null}
          <TextField label="Notes (optional)" value={notes} onChangeText={setNotes}
            placeholder="Invoice ref or reminder..." multiline />
          <TextField label="Tags (optional)" value={tagsText} onChangeText={setTagsText}
            placeholder="e.g., family health" autoCapitalize="none"
            hint="Separate tags with spaces. Search #family later." />
          {tagSuggestions.length > 0 ? (
            <View style={styles.chipsWrap}>
              {tagSuggestions.map((tag) => (
                <Chip key={tag} label={`#${tag}`} onPress={() => setTagsText(`${tagsText} ${tag}`.trim())} />
              ))}
            </View>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Split across categories"
            accessibilityState={{ expanded: splitOn }}
            onPress={() => {
              const next = !splitOn; setSplitOn(next);
              if (next && splitLines.length < 2) {
                setSplitLines([
                  { category_id: categoryId, amount: amount },
                  { category_id: '', amount: '' },
                ]);
              }
            }}
            style={({ pressed }) => [styles.moreToggle, pressed && styles.pressed]}>
            <Text style={styles.moreLabel}>Split across categories</Text>
            <Ionicons name={splitOn ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSecondary} />
          </Pressable>
          {splitOn ? (
            <>
              <Text style={styles.selectedHint}>Lines must add up to the total amount. Balances count the total once.</Text>
              {splitLines.map((line, i) => (
                <View key={i}>
                  <AmountField label={`Line ${i + 1} amount`} value={line.amount}
                    currencySymbol={currencySymbol}
                    onChangeText={(v) => setSplitLines(splitLines.map((l, j) => j === i ? { ...l, amount: v } : l))} />
                  <View style={styles.chipsWrap}>
                    {categories.filter((c) => c.kind === type).map((c) => (
                      <Chip key={c.id} label={c.name} selected={line.category_id === c.id}
                        onPress={() => setSplitLines(splitLines.map((l, j) => j === i ? { ...l, category_id: c.id } : l))} />
                    ))}
                  </View>
                  {splitLines.length > 2 ? (
                    <Button label="Remove line" variant="ghost"
                      onPress={() => setSplitLines(splitLines.filter((_, j) => j !== i))} />
                  ) : null}
                </View>
              ))}
              <Button label="Add split line" variant="secondary"
                onPress={() => setSplitLines([...splitLines, { category_id: '', amount: '' }])} />
              {submitted && splitErr ? <Text style={styles.error}>{splitErr}</Text> : null}
            </>
          ) : null}
        </>
      ) : null}
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    groupLabel: { ...typography.label, color: colors.textSecondary },
    subLabel: { ...typography.caption, color: colors.textMuted },
    chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    error: { ...typography.caption, color: colors.expense },
    selectedHint: { ...typography.caption, color: colors.textMuted },
    catGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    catTile: {
      width: '23%', minHeight: 76, alignItems: 'center', justifyContent: 'center', gap: 4,
      paddingVertical: spacing.sm, paddingHorizontal: 2, borderRadius: radius.md,
      borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card,
    },
    catTileSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
    catIcon: { width: 36, height: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
    catLabel: { ...typography.caption, color: colors.textSecondary, textAlign: 'center' },
    catLabelSelected: { color: colors.text, fontWeight: '700' },
    moreToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: MIN_TOUCH_TARGET },
    moreLabel: { ...typography.label, color: colors.textSecondary },
    pressed: { opacity: 0.6 },
  });
