import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, IconButton } from '../components/Button';
import { Chip } from '../components/Chip';
import { TextField } from '../components/Fields';
import { MoneyText } from '../components/ListRow';
import { QuickAddModal } from '../components/QuickAddModal';
import { AppHeader, Screen } from '../components/Screen';
import { ScopeToggle } from '../components/ScopeToggle';
import { Badge, Card, EmptyState } from '../components/UiPrimitives';
import { radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import type { Transaction } from '../types/domain';
import { confirmAction } from '../utils/alerts';
import { filterByScope, formatCurrency, formatShortDate, getCategoryDisplayName } from '../utils/finance';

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
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedType, setSelectedType] = useState<'all' | 'expense' | 'income'>('all');
  const [selectedTrip, setSelectedTrip] = useState<string | null>(null);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const scoped = useMemo(() => filterByScope(transactions, scope), [transactions, scope]);
  const tripTags = useMemo(() => {
    const set = new Set<string>();
    for (const tx of scoped) if (tx.trip_tag) set.add(tx.trip_tag);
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
    confirmAction('Delete this entry?', `"${tx.title}" will be removed from your ledger.`, 'Delete', () => {
      void deleteTransaction(tx.id);
    });
  };

  return (
    <Screen scroll={false} contentStyle={styles.content}>
      <AppHeader
        title="Transactions Ledger"
        subtitle={`${filtered.length} entries · Net ${formatCurrency(filteredTotal, currencySymbol, currencyCode, { signed: true })}`}
        right={
          <Button
            label="Quick Add"
            icon="add"
            accessibilityLabel="Quick add transaction"
            onPress={() => setQuickAddOpen(true)}
          />
        }
      />
      <ScopeToggle />
      <TextField
        label="Search"
        value={search}
        onChangeText={setSearch}
        placeholder="Search title, category, account, trip..."
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
        {(['all', 'expense', 'income'] as const).map((t) => (
          <Chip
            key={t}
            label={t === 'all' ? 'All' : t === 'expense' ? 'Expenses' : 'Income'}
            selected={selectedType === t}
            onPress={() => setSelectedType(t)}
          />
        ))}
        {tripTags.map((tag) => (
          <Chip
            key={tag}
            label={`#${tag}`}
            selected={selectedTrip === tag}
            onPress={() => setSelectedTrip(selectedTrip === tag ? null : tag)}
          />
        ))}
      </ScrollView>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <EmptyState
            title="No matching transactions"
            description="Adjust filters or log a new transaction."
            icon="list-outline"
            ctaLabel="Quick Add"
            onCtaPress={() => setQuickAddOpen(true)}
          />
        }
        renderItem={({ item }) => {
          const cat = categoryMap.get(item.category_id);
          const acc = accountMap.get(item.account_id);
          const isIncome = item.type === 'income';
          return (
            <Card style={styles.txCard}>
              <View style={styles.txTop}>
                <View style={[styles.catIconBox, { backgroundColor: `${cat?.color ?? colors.primary}22` }]}>
                  <Ionicons
                    name={(cat?.icon as keyof typeof Ionicons.glyphMap) ?? 'pricetag-outline'}
                    size={18}
                    color={cat?.color ?? colors.primary}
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
                  <MoneyText
                    amount={isIncome ? item.amount : -item.amount}
                    currencySymbol={currencySymbol}
                    signed
                  />
                  <Text style={styles.txDate}>{formatShortDate(item.occurred_at)}</Text>
                </View>
              </View>
              <View style={styles.txFooter}>
                <View style={styles.badges}>
                  <Badge
                    label={getMemberLabel(item.created_by)}
                    color={colors.textSecondary}
                    backgroundColor={colors.cardElevated}
                  />
                  {item.visibility === 'private' ? (
                    <Badge label="Private" color={colors.warning} backgroundColor={colors.warningSoft} />
                  ) : null}
                  {item.trip_tag ? (
                    <Badge label={`#${item.trip_tag}`} color={colors.info} backgroundColor={colors.infoSoft} />
                  ) : null}
                </View>
                <IconButton
                  icon="trash-outline"
                  label={`Delete ${item.title}`}
                  color={colors.textMuted}
                  size={18}
                  onPress={() => handleDelete(item)}
                />
              </View>
            </Card>
          );
        }}
      />
      <QuickAddModal visible={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    content: { paddingBottom: spacing.sm },
    filterRow: { gap: spacing.sm, paddingVertical: spacing.xs },
    listContent: { paddingBottom: 40, gap: spacing.sm },
    txCard: { padding: spacing.md, gap: spacing.sm },
    txTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    catIconBox: {
      width: 40,
      height: 40,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
    },
    txInfo: { flex: 1, gap: 2 },
    txTitle: { ...typography.bodyStrong, color: colors.text },
    txMeta: { ...typography.caption, color: colors.textMuted },
    txAmountCol: { alignItems: 'flex-end', gap: 2 },
    txDate: { ...typography.caption, color: colors.textMuted },
    txFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1 },
  });
