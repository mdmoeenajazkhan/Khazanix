import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';

import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { TransactionDetailSheet } from '../components/DetailSheets';
import { TextField } from '../components/Fields';
import { SettingsAvatarButton } from '../components/HeaderActions';
import { Avatar, MoneyText } from '../components/ListRow';
import { QuickAddModal } from '../components/QuickAddModal';
import { RecurringSheet } from '../components/RecurringSheet';
import { allTags, dueTemplates, isSplit, tagTotals } from '../utils/ledger';
import { AppHeader, BottomSheet, Screen } from '../components/Screen';
import { ScopeToggle } from '../components/ScopeToggle';
import { WorkspaceSwitcher } from '../components/WorkspaceSwitcher';
import { useToast } from '../components/Toast';
import { Badge, EmptyState } from '../components/UiPrimitives';
import { radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { Transaction } from '../types/domain';
import {
  filterByScope,
  filterLedgerTransactions,
  formatCurrency,
  getCategoryDisplayName,
  groupTransactionsByDate,
  todayIsoDate,
} from '../utils/finance';

/**
 * Ledger (DESIGN.md §5.5, UI-3): compact rows grouped by date with day
 * totals, tap → detail (Edit/Delete), long-press → Edit/Delete menu,
 * delete + Undo, filters behind one button with active pills.
 * Swipe actions need a gesture library (not installed); long-press +
 * detail actions cover it without a new native dependency.
 */
export function TransactionsScreen({
  onOpenSettings,
  onQuickAdd,
  categoryFilter,
  onClearCategoryFilter,
}: {
  onOpenSettings: () => void;
  onQuickAdd: () => void;
  categoryFilter: { categoryId: string; categoryName: string } | null;
  onClearCategoryFilter: () => void;
}) {
  const {
    transactions, accounts, categories, scope, currencySymbol, currencyCode, templates,
    getMemberLabel, getMemberColor, deleteTransaction, restoreTransaction, canWriteActive,
  } = useAppData();
  const { colors } = useTheme();
  const { showToast } = useToast();
  const styles = useThemedStyles(createStyles);

  const [search, setSearch] = useState('');
  const [selectedType, setSelectedType] = useState<'all' | 'expense' | 'income'>('all');
  const [selectedTrip, setSelectedTrip] = useState<string | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailTx, setDetailTx] = useState<Transaction | null>(null);
  const [menuTx, setMenuTx] = useState<Transaction | null>(null);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [recurringOpen, setRecurringOpen] = useState(false);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  // D2: private entries only in the owner's own scope (filterByScope).
  const scoped = useMemo(() => filterByScope(transactions, scope), [transactions, scope]);
  const tripTags = useMemo(() => {
    const set = new Set<string>();
    for (const tx of scoped) if (tx.trip_tag) set.add(tx.trip_tag);
    return Array.from(set).sort();
  }, [scoped]);

  const filtered = useMemo(
    () =>
      filterLedgerTransactions(scoped, categories, accounts, {
        search,
        type: selectedType,
        tripTag: selectedTrip,
        categoryId: categoryFilter?.categoryId ?? null,
        accountId: selectedAccountId,
        tag: selectedTag,
      }),
    [scoped, categories, accounts, search, selectedType, selectedTrip, categoryFilter, selectedAccountId, selectedTag]
  );
  const groups = useMemo(() => groupTransactionsByDate(filtered), [filtered]);
  const filteredNet = useMemo(
    () => filtered.reduce((sum, tx) => sum + (tx.type === 'income' ? tx.amount : -tx.amount), 0),
    [filtered]
  );
  const dueCount = dueTemplates(templates, scope, todayIsoDate()).length;
  const tagTotalRows = tagTotals(scoped);
  const activeFilterCount =
    (selectedType !== 'all' ? 1 : 0) +
    (selectedTrip ? 1 : 0) +
    (selectedAccountId ? 1 : 0) +
    (categoryFilter ? 1 : 0) +
    (selectedTag ? 1 : 0);

  const clearFilters = () => {
    setSelectedType('all');
    setSelectedTrip(null);
    setSelectedAccountId(null);
    setSelectedTag(null);
    onClearCategoryFilter();
  };

  const handleDelete = (tx: Transaction) => {
    setMenuTx(null);
    setDetailTx(null);
    void deleteTransaction(tx.id).then(() =>
      showToast({
        message: 'Entry deleted.',
        actionLabel: 'Undo',
        onAction: () => void restoreTransaction(tx.id),
      })
    );
  };

  const fmt = (value: number) =>
    formatCurrency(value, currencySymbol, currencyCode, { signed: true });

  return (
    <Screen scroll={false} contentStyle={styles.content}>
      <AppHeader
        title="Ledger"
        subtitle="Tap an entry for details · long-press for actions"
        right={<SettingsAvatarButton onPress={onOpenSettings} />}
      />
      <WorkspaceSwitcher />
      <ScopeToggle />
      <View style={styles.searchRow}>
        <View style={styles.searchFlex}>
          <TextField
            label="Search"
            value={search}
            onChangeText={setSearch}
            placeholder="Search title, category, account, #tag..."
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={activeFilterCount > 0 ? `Filters, ${activeFilterCount} active` : 'Filters'}
          onPress={() => setFiltersOpen(true)}
          style={({ pressed }) => [styles.filterButton, pressed && styles.pressed]}
        >
          <Ionicons name="options-outline" size={20} color={colors.primary} />
          <Text style={styles.filterButtonLabel}>
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Text>
        </Pressable>
      </View>

      {activeFilterCount > 0 ? (
        <View style={styles.pillsRow}>
          {categoryFilter ? (
            <Chip
              label={`${categoryFilter.categoryName} ✕`}
              selected
              accessibilityLabel={`Showing ${categoryFilter.categoryName} only. Tap to clear.`}
              onPress={onClearCategoryFilter}
            />
          ) : null}
          {selectedType !== 'all' ? (
            <Chip
              label={`${selectedType === 'expense' ? 'Expenses' : 'Income'} ✕`}
              selected
              onPress={() => setSelectedType('all')}
            />
          ) : null}
          {selectedTrip ? (
            <Chip label={`#${selectedTrip} ✕`} selected onPress={() => setSelectedTrip(null)} />
          ) : null}
          {selectedAccountId ? (
            <Chip
              label={`${accountMap.get(selectedAccountId)?.name ?? 'Account'} ✕`}
              selected
              onPress={() => setSelectedAccountId(null)}
            />
          ) : null}
          <Chip label="Clear all" onPress={clearFilters} />
        </View>
      ) : null}

      <View style={styles.summaryBar} accessibilityLabel={`${filtered.length} entries, net ${fmt(filteredNet)}`}>
        <Text style={styles.summaryText}>{filtered.length} entries</Text>
        <Text style={styles.summaryText}>Net {fmt(filteredNet)}</Text>
      </View>

      <View style={styles.pillsRow}>
        <Chip label={dueCount > 0 ? `Recurring · ${dueCount} due to confirm` : 'Recurring entries'}
          selected={dueCount > 0} onPress={() => setRecurringOpen(true)} />
        {tagTotalRows.slice(0, 4).map((x) => (
          <Chip key={x.tag} label={`#${x.tag} ${fmt(-x.amount)}`} selected={selectedTag === x.tag}
            onPress={() => setSelectedTag(selectedTag === x.tag ? null : x.tag)} />
        ))}
      </View>
      <SectionList
        sections={groups.map((g) => ({ title: g.label, net: g.net, data: g.transactions }))}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        stickySectionHeadersEnabled={false}
        ListEmptyComponent={
          <EmptyState
            title="No matching entries"
            description="Adjust filters or log a new entry."
            icon="list-outline"
            ctaLabel="Add entry"
            onCtaPress={onQuickAdd}
          />
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.dayHeader}>
            <Text style={styles.dayLabel}>{section.title}</Text>
            <Text style={styles.dayNet}>{fmt(section.net)}</Text>
          </View>
        )}
        renderItem={({ item }) => {
          const cat = categoryMap.get(item.category_id);
          const acc = accountMap.get(item.account_id);
          const isIncome = item.type === 'income';
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.title}, ${fmt(isIncome ? item.amount : -item.amount)}. Tap for details, long-press for actions.`}
              onPress={() => setDetailTx(item)}
              onLongPress={() => setMenuTx(item)}
              delayLongPress={350}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={[styles.catIconBox, { backgroundColor: `${cat?.color ?? colors.primary}22` }]}>
                <Ionicons
                  name={(cat?.icon as keyof typeof Ionicons.glyphMap) ?? 'pricetag-outline'}
                  size={18}
                  color={cat?.color ?? colors.primary}
                />
              </View>
              <View style={styles.rowInfo}>
                <Text style={styles.rowTitle} numberOfLines={1}>{item.title}</Text>
                <Text style={styles.rowMeta} numberOfLines={1}>
                  {getCategoryDisplayName(item.category_id, categoryMap)} · {acc?.name ?? 'Account'}
                  {item.trip_tag ? ` · #${item.trip_tag}` : ''}{(item.tags ?? []).map((x) => ` · #${x}`).join('')}{isSplit(item) ? ' · Split' : ''}
                </Text>
              </View>
              {item.visibility === 'private' ? (
                <Badge label="Private" color={colors.warning} backgroundColor={colors.warningSoft} />
              ) : null}
              <Avatar name={getMemberLabel(item.created_by)} color={getMemberColor(item.created_by)} size={26} />
              <MoneyText
                amount={isIncome ? item.amount : -item.amount}
                currencySymbol={currencySymbol}
                signed
              />
            </Pressable>
          );
        }}
      />

      <BottomSheet visible={filtersOpen} title="Filters" onClose={() => setFiltersOpen(false)}
        footer={<Button label="Done" onPress={() => setFiltersOpen(false)} />}>
        <Text style={styles.groupLabel}>Type</Text>
        <View style={styles.pillsRow}>
          {(['all', 'expense', 'income'] as const).map((t) => (
            <Chip
              key={t}
              label={t === 'all' ? 'All' : t === 'expense' ? 'Expenses' : 'Income'}
              selected={selectedType === t}
              onPress={() => setSelectedType(t)}
            />
          ))}
        </View>
        <Text style={styles.groupLabel}>Account</Text>
        <View style={styles.pillsRow}>
          <Chip label="All accounts" selected={!selectedAccountId} onPress={() => setSelectedAccountId(null)} />
          {accounts.map((acc) => (
            <Chip
              key={acc.id}
              label={acc.name}
              selected={selectedAccountId === acc.id}
              onPress={() => setSelectedAccountId(acc.id)}
            />
          ))}
        </View>
        {tripTags.length > 0 ? (
          <>
            <Text style={styles.groupLabel}>Trip / event</Text>
            <View style={styles.pillsRow}>
              <Chip label="All trips" selected={!selectedTrip} onPress={() => setSelectedTrip(null)} />
              {tripTags.map((tag) => (
                <Chip
                  key={tag}
                  label={`#${tag}`}
                  selected={selectedTrip === tag}
                  onPress={() => setSelectedTrip(selectedTrip === tag ? null : tag)}
                />
              ))}
            </View>
          </>
        ) : null}
        {allTags(transactions, scope).length > 0 ? (
          <>
            <Text style={styles.groupLabel}>Tags</Text>
            <View style={styles.pillsRow}>
              <Chip label="All tags" selected={!selectedTag} onPress={() => setSelectedTag(null)} />
              {allTags(transactions, scope).map((tag) => (
                <Chip key={tag} label={`#${tag}`} selected={selectedTag === tag}
                  onPress={() => setSelectedTag(selectedTag === tag ? null : tag)} />
              ))}
            </View>
          </>
        ) : null}
        {activeFilterCount > 0 ? (
          <Button label="Clear all filters" variant="ghost" onPress={clearFilters} />
        ) : null}
      </BottomSheet>

      <BottomSheet visible={Boolean(menuTx)} title={menuTx?.title ?? 'Entry'} onClose={() => setMenuTx(null)}>
        {menuTx ? (
          <>
            <Button
              label="Edit"
              icon="create-outline"
              disabled={!canWriteActive}
              accessibilityLabel={`Edit ${menuTx.title}`}
              onPress={() => { setEditingTx(menuTx); setMenuTx(null); }}
            />
            <Button
              label="Delete"
              variant="danger"
              icon="trash-outline"
              disabled={!canWriteActive}
              accessibilityLabel={`Delete ${menuTx.title}`}
              onPress={() => handleDelete(menuTx)}
            />
          </>
        ) : null}
      </BottomSheet>

      <RecurringSheet visible={recurringOpen} onClose={() => setRecurringOpen(false)} />
      <TransactionDetailSheet transaction={detailTx} onClose={() => setDetailTx(null)} />
      <QuickAddModal
        visible={Boolean(editingTx)}
        editing={editingTx}
        onClose={() => setEditingTx(null)}
      />
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: { paddingBottom: spacing.sm },
    searchRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
    searchFlex: { flex: 1 },
    filterButton: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
      minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.md,
      borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card,
    },
    filterButtonLabel: { ...typography.label, color: colors.primary },
    pillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    summaryBar: {
      flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
      paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border,
    },
    summaryText: { ...typography.label, color: colors.textSecondary },
    listContent: { paddingBottom: 40 },
    dayHeader: {
      flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
      paddingTop: spacing.lg, paddingBottom: spacing.xs,
    },
    dayLabel: { ...typography.label, color: colors.textSecondary },
    dayNet: { ...typography.caption, color: colors.textMuted, fontVariant: ['tabular-nums'] },
    row: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.md,
      minHeight: 60, paddingVertical: spacing.sm,
      borderBottomWidth: 1, borderBottomColor: colors.border,
    },
    catIconBox: {
      width: 40, height: 40, borderRadius: radius.md,
      alignItems: 'center', justifyContent: 'center',
    },
    rowInfo: { flex: 1, gap: 2 },
    rowTitle: { ...typography.bodyStrong, color: colors.text },
    rowMeta: { ...typography.caption, color: colors.textMuted },
    groupLabel: { ...typography.label, color: colors.textSecondary },
    pressed: { opacity: 0.6 },
  });
