import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { QuickAddModal } from '../components/QuickAddModal';
import { ScopeToggle } from '../components/ScopeToggle';
import { Badge, Card, EmptyState } from '../components/UiPrimitives';
import { theme } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import type { Transaction } from '../types/domain';
import { confirmAction } from '../utils/alerts';
import {
  filterByScope,
  formatCurrency,
  formatShortDate,
  getCategoryDisplayName,
} from '../utils/finance';

export function TransactionsScreen() {
  const {
    transactions,
    accounts,
    categories,
    scope,
    currencySymbol,
    currencyCode,
    getMemberLabel,
    deleteTransaction,
  } = useAppData();

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedType, setSelectedType] = useState<'all' | 'expense' | 'income'>('all');
  const [selectedTrip, setSelectedTrip] = useState<string | null>(null);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const scoped = useMemo(() => filterByScope(transactions, scope), [transactions, scope]);

  const tripTags = useMemo(() => {
    const set = new Set<string>();
    for (const tx of scoped) {
      if (tx.trip_tag) set.add(tx.trip_tag);
    }
    return Array.from(set).sort();
  }, [scoped]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scoped.filter((tx) => {
      if (selectedType !== 'all' && tx.type !== selectedType) return false;
      if (selectedTrip && tx.trip_tag !== selectedTrip) return false;
      if (!q) return true;
      const catLabel = getCategoryDisplayName(tx.category_id, categoryMap).toLowerCase();
      const accLabel = (accountMap.get(tx.account_id)?.name ?? '').toLowerCase();
      return (
        tx.title.toLowerCase().includes(q) ||
        catLabel.includes(q) ||
        accLabel.includes(q) ||
        (tx.trip_tag?.toLowerCase().includes(q) ?? false) ||
        (tx.notes?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [scoped, search, selectedType, selectedTrip, categoryMap, accountMap]);

  const filteredTotal = useMemo(
    () => filtered.reduce((sum, tx) => sum + (tx.type === 'income' ? tx.amount : -tx.amount), 0),
    [filtered]
  );

  const handleDelete = (tx: Transaction) => {
    confirmAction(
      'Soft-delete transaction?',
      `"${tx.title}" will be hidden and marked deleted (is_deleted = 1) for safe future sync.`,
      'Delete',
      () => {
        void deleteTransaction(tx.id);
      }
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.headerBlock}>
        <View style={styles.titleRow}>
          <View>
            <Text style={styles.heading}>Transactions Ledger</Text>
            <Text style={styles.subheading}>
              {filtered.length} entries · Net{' '}
              {formatCurrency(filteredTotal, currencySymbol, currencyCode, { signed: true })}
            </Text>
          </View>
          <Pressable
            onPress={() => setQuickAddOpen(true)}
            style={styles.addBtn}
            accessibilityLabel="Quick add transaction"
          >
            <Ionicons name="add" size={18} color={theme.colors.background} />
            <Text style={styles.addBtnText}>Quick Add</Text>
          </Pressable>
        </View>

        <ScopeToggle />

        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={16} color={theme.colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Search title, category, account, trip..."
            placeholderTextColor={theme.colors.textMuted}
            clearButtonMode="while-editing"
          />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {(['all', 'expense', 'income'] as const).map((t) => {
            const active = selectedType === t;
            return (
              <Pressable
                key={t}
                onPress={() => setSelectedType(t)}
                style={[styles.filterChip, active && styles.filterChipActive]}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive]}>
                  {t === 'all' ? 'All' : t === 'expense' ? 'Expenses' : 'Income'}
                </Text>
              </Pressable>
            );
          })}
          {tripTags.map((tag) => {
            const active = selectedTrip === tag;
            return (
              <Pressable
                key={tag}
                onPress={() => setSelectedTrip(active ? null : tag)}
                style={[styles.filterChip, active && styles.filterChipTrip]}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive]}>#{tag}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <EmptyState
            title="No matching transactions"
            description="Adjust filters or tap + Quick Add to log a new transaction."
          />
        }
        renderItem={({ item }) => {
          const cat = categoryMap.get(item.category_id);
          const acc = accountMap.get(item.account_id);
          const isIncome = item.type === 'income';
          return (
            <Card style={styles.txCard}>
              <View style={styles.txTop}>
                <View style={[styles.catIconBox, { backgroundColor: `${cat?.color ?? '#38BDF8'}22` }]}>
                  <Ionicons
                    name={(cat?.icon as keyof typeof Ionicons.glyphMap) ?? 'pricetag-outline'}
                    size={18}
                    color={cat?.color ?? theme.colors.primary}
                  />
                </View>

                <View style={styles.txInfo}>
                  <Text style={styles.txTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.txMeta} numberOfLines={1}>
                    {getCategoryDisplayName(item.category_id, categoryMap)} · {acc?.name ?? 'Account'}
                  </Text>
                </View>

                <View style={styles.txAmountCol}>
                  <Text
                    style={[
                      styles.txAmount,
                      { color: isIncome ? theme.colors.income : theme.colors.text },
                    ]}
                  >
                    {formatCurrency(isIncome ? item.amount : -item.amount, currencySymbol, currencyCode, {
                      signed: true,
                    })}
                  </Text>
                  <Text style={styles.txDate}>{formatShortDate(item.occurred_at)}</Text>
                </View>
              </View>

              <View style={styles.txFooter}>
                <View style={styles.badges}>
                  <Badge
                    label={getMemberLabel(item.created_by)}
                    color={theme.colors.textSecondary}
                    backgroundColor={theme.colors.cardElevated}
                  />
                  {item.visibility === 'private' ? (
                    <Badge
                      label="Private"
                      color={theme.colors.warning}
                      backgroundColor={theme.colors.warningSoft}
                    />
                  ) : null}
                  {item.trip_tag ? (
                    <Badge
                      label={`#${item.trip_tag}`}
                      color={theme.colors.primary}
                      backgroundColor={theme.colors.primarySoft}
                    />
                  ) : null}
                </View>

                <Pressable
                  onPress={() => handleDelete(item)}
                  hitSlop={8}
                  accessibilityLabel={`Delete ${item.title}`}
                >
                  <Ionicons name="trash-outline" size={16} color={theme.colors.textMuted} />
                </Pressable>
              </View>
            </Card>
          );
        }}
      />

      <QuickAddModal visible={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  headerBlock: {
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.lg,
    paddingBottom: theme.spacing.sm,
    gap: theme.spacing.md,
  },
  titleRow: {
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
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.spacing.md,
    height: 42,
  },
  searchInput: {
    flex: 1,
    color: theme.colors.text,
    fontSize: theme.fontSize.sm,
  },
  filterRow: {
    gap: theme.spacing.sm,
    paddingBottom: 2,
  },
  filterChip: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 6,
  },
  filterChipActive: {
    backgroundColor: theme.colors.primaryDark,
    borderColor: theme.colors.primary,
  },
  filterChipTrip: {
    backgroundColor: theme.colors.purpleSoft,
    borderColor: theme.colors.purple,
  },
  filterText: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
  },
  filterTextActive: {
    color: theme.colors.white,
  },
  listContent: {
    padding: theme.spacing.lg,
    paddingTop: theme.spacing.sm,
    paddingBottom: 40,
    gap: theme.spacing.sm,
  },
  txCard: {
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  txTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  catIconBox: {
    width: 40,
    height: 40,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txInfo: {
    flex: 1,
    gap: 2,
  },
  txTitle: {
    color: theme.colors.text,
    fontSize: theme.fontSize.md,
    fontWeight: '700',
  },
  txMeta: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
  },
  txAmountCol: {
    alignItems: 'flex-end',
    gap: 2,
  },
  txAmount: {
    fontSize: theme.fontSize.md,
    fontWeight: '800',
  },
  txDate: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
  },
  txFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: 'rgba(38, 52, 73, 0.7)',
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
  },
});
