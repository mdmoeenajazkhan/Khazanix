import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { pickCsvText } from '../services/backupService';
import type { Visibility } from '../types/domain';
import { showMessage } from '../utils/alerts';
import {
  learnCategoryRule,
  markDuplicates,
  parseImportCsv,
  type ImportCandidate,
  type ImportSource,
} from '../utils/capture';
import { formatCurrency, getCategoryDisplayName } from '../utils/finance';
import { Button } from './Button';
import { Chip, SegmentedControl } from './Chip';
import { TextField } from './Fields';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';

const SOURCE_LABELS: Record<ImportSource, string> = {
  bank: 'Bank statement',
  'money-manager': 'Money Manager export',
  ivy: 'Ivy Wallet export',
  generic: 'CSV file',
};
const RENDER_LIMIT = 200;

/**
 * CSV import review (#17): pick a bank statement / Money Manager / Ivy file
 * (or paste CSV text), review every row, then import into one chosen
 * account. Duplicates start excluded; nothing is created before review.
 */
export function ImportSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  if (!visible) return null;
  return <ImportForm onClose={onClose} />;
}

function ImportForm({ onClose }: { onClose: () => void }) {
  const {
    accounts, categories, transactions, prefs, household, activeMember, canWriteActive,
    currencySymbol, currencyCode, importTransactions, deleteTransactions, updatePreferences,
  } = useAppData();
  const { colors } = useTheme();
  const { showToast } = useToast();
  const styles = useThemedStyles(createStyles);

  const [rows, setRows] = useState<ImportCandidate[]>([]);
  const [source, setSource] = useState<ImportSource | null>(null);
  const [failed, setFailed] = useState(0);
  const [fileName, setFileName] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [accountId, setAccountId] = useState(
    accounts.find((a) => a.id === prefs.last_used_account_id)?.id ?? accounts[0]?.id ?? ''
  );
  const [visibility, setVisibility] = useState<Visibility>('shared');
  const [changedKeys, setChangedKeys] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string | null>(null);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const fallbackCategoryId = (type: ImportCandidate['type']) =>
    categories.find((c) => c.kind === type && c.parent_id === null)?.id ?? '';
  const included = rows.filter((r) => r.include);
  const duplicateCount = rows.filter((r) => r.duplicate).length;

  const loadText = (text: string, name: string) => {
    const parsed = parseImportCsv(text, categories, prefs.category_rules ?? []);
    const withDuplicates = markDuplicates(parsed.rows, transactions);
    setRows(
      withDuplicates.map((row) => ({
        ...row,
        category_id: row.category_id ?? fallbackCategoryId(row.type),
      }))
    );
    setSource(parsed.source);
    setFailed(parsed.failed);
    setFileName(name);
    setChangedKeys(new Set());
    setReport(null);
    if (parsed.rows.length === 0) {
      showMessage(
        'Nothing to import',
        'No dated money rows were found. Bank statements and Money Manager / Ivy CSV exports work best.'
      );
    }
  };

  const handlePick = async () => {
    try {
      setBusy(true);
      const picked = await pickCsvText();
      if (picked) loadText(picked.text, picked.fileName);
    } catch (err) {
      showMessage('Could not read file', err instanceof Error ? err.message : 'Try another CSV file.');
    } finally {
      setBusy(false);
    }
  };

  const cycleCategory = (row: ImportCandidate) => {
    const options = categories.filter((c) => c.kind === row.type);
    if (options.length === 0) return;
    const index = options.findIndex((c) => c.id === row.category_id);
    const next = options[(index + 1) % options.length];
    setRows((current) =>
      current.map((r) => (r.key === row.key ? { ...r, category_id: next.id } : r))
    );
    setChangedKeys((current) => new Set(current).add(row.key));
  };

  const handleImport = async () => {
    if (!activeMember || !canWriteActive || !accountId || included.length === 0) return;
    try {
      setBusy(true);
      const created = await importTransactions(
        included.map((row) => ({
          account_id: accountId,
          category_id: row.category_id ?? fallbackCategoryId(row.type),
          type: row.type,
          amount: row.amount,
          occurred_at: row.occurred_at,
          title: row.title,
          notes: row.account_name ? `Imported from ${SOURCE_LABELS[source ?? 'generic']} (account: ${row.account_name})` : `Imported from ${SOURCE_LABELS[source ?? 'generic']}`,
          created_by: activeMember.id,
          visibility,
          tags: row.tags ?? [],
          split_lines: row.split_lines ?? [],
        }))
      );
      // Learn rules only from categories the user deliberately changed.
      let rules = prefs.category_rules ?? [];
      for (const row of included) {
        if (changedKeys.has(row.key) && row.category_id) {
          rules = learnCategoryRule(rules, row.title, row.category_id, household?.id);
        }
      }
      if (rules !== (prefs.category_rules ?? [])) {
        await updatePreferences({ category_rules: rules });
      }
      const skipped = rows.length - included.length;
      setReport(
        `Imported ${created.length} ${created.length === 1 ? 'entry' : 'entries'}` +
          (skipped > 0 ? `, skipped ${skipped}` : '') +
          (failed > 0 ? `, ${failed} rows could not be read` : '') +
          '.'
      );
      setRows([]);
      showToast({
        message: `Imported ${created.length} entries.`,
        actionLabel: 'Undo import',
        onAction: () => void deleteTransactions(created.map((t) => t.id)),
      });
    } catch (err) {
      showMessage('Import failed', err instanceof Error ? err.message : 'Nothing was imported.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      visible
      title="Import entries"
      onClose={onClose}
      footer={
        rows.length > 0 ? (
          <Button
            label={busy ? 'Importing…' : `Import ${included.length} ${included.length === 1 ? 'entry' : 'entries'}`}
            loading={busy}
            disabled={!canWriteActive || !accountId || included.length === 0}
            accessibilityLabel="Import selected entries"
            onPress={() => void handleImport()}
          />
        ) : undefined
      }
    >
      <Text style={styles.hint}>
        Bring in a bank statement or a Money Manager / Ivy Wallet CSV. You review every row
        first — duplicates start switched off, and nothing leaves this device.
      </Text>
      {!canWriteActive && activeMember ? (
        <Text style={styles.hint}>
          {activeMember.display_name} is a viewer and cannot import. Switch the active member
          in Settings → Members first.
        </Text>
      ) : null}
      <Button
        label={busy ? 'Opening…' : 'Choose CSV file'}
        variant="secondary"
        disabled={busy || !canWriteActive}
        accessibilityLabel="Choose CSV file to import"
        onPress={() => void handlePick()}
      />
      <TextField
        label="Or paste CSV text"
        value={pasteText}
        onChangeText={setPasteText}
        placeholder="Date,Description,Debit,Credit…"
        multiline
        autoCapitalize="none"
      />
      {pasteText.trim() ? (
        <Button
          label="Review pasted CSV"
          variant="ghost"
          disabled={!canWriteActive}
          onPress={() => loadText(pasteText, 'Pasted CSV')}
        />
      ) : null}
      {report ? <Text style={styles.report}>{report}</Text> : null}

      {rows.length > 0 ? (
        <>
          <Text style={styles.groupLabel}>
            {fileName} · {SOURCE_LABELS[source ?? 'generic']} · {rows.length} rows
            {duplicateCount > 0 ? ` · ${duplicateCount} duplicates off` : ''}
            {failed > 0 ? ` · ${failed} unreadable` : ''}
          </Text>
          <Text style={styles.groupLabel}>Add to account</Text>
          <View style={styles.chipsWrap}>
            {accounts.map((acc) => (
              <Chip key={acc.id} label={acc.name} selected={acc.id === accountId} onPress={() => setAccountId(acc.id)} />
            ))}
          </View>
          {accounts.length === 0 ? (
            <Text style={styles.hint}>Add an account in Settings → Household first.</Text>
          ) : null}
          <Text style={styles.hint}>
            Every row goes into the account you pick above, even if the file names another
            account — the file&apos;s account name is kept in the entry note.
          </Text>
          <Text style={styles.groupLabel}>Visibility</Text>
          <SegmentedControl<Visibility>
            accessibilityLabel="Import visibility"
            value={visibility}
            onChange={setVisibility}
            options={[{ key: 'shared', label: 'Shared' }, { key: 'private', label: 'Private' }]}
          />
          <Text style={styles.hint}>
            Tap a row to include or skip it. Tap its category to change it — Khazanix
            remembers that choice for similar rows next time.
          </Text>
          {rows.slice(0, RENDER_LIMIT).map((row) => (
            <View key={row.key} style={[styles.row, !row.include && styles.rowOff]}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={`${row.include ? 'Skip' : 'Include'} ${row.title}`}
                accessibilityState={{ checked: row.include }}
                onPress={() =>
                  setRows((current) =>
                    current.map((r) => (r.key === row.key ? { ...r, include: !r.include } : r))
                  )
                }
                style={styles.rowMain}
              >
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {row.include ? '✓ ' : '○ '}{row.title}
                  {row.duplicate ? ' · duplicate' : ''}
                </Text>
                <Text style={styles.rowMeta}>
                  {row.occurred_at} · {row.type === 'income' ? '+' : '−'}
                  {formatCurrency(row.amount, currencySymbol, currencyCode)}
                  {row.account_name ? ` · ${row.account_name}` : ''}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Category for ${row.title}: ${row.category_id ? getCategoryDisplayName(row.category_id, categoryMap) : 'none'}. Tap to change.`}
                onPress={() => cycleCategory(row)}
                style={styles.categoryButton}
              >
                <Text style={[styles.categoryText, { color: colors.primary }]} numberOfLines={1}>
                  {row.category_id ? getCategoryDisplayName(row.category_id, categoryMap) : 'Pick category'}
                </Text>
              </Pressable>
            </View>
          ))}
          {rows.length > RENDER_LIMIT ? (
            <Text style={styles.hint}>
              Showing the first {RENDER_LIMIT} rows for review; all {rows.length} rows follow
              the include/duplicate choices above.
            </Text>
          ) : null}
        </>
      ) : null}
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    hint: { ...typography.caption, color: colors.textMuted },
    report: { ...typography.body, color: colors.income },
    groupLabel: { ...typography.label, color: colors.textSecondary },
    chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    row: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
      paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border,
    },
    rowOff: { opacity: 0.45 },
    rowMain: { flex: 1, gap: 2 },
    rowTitle: { ...typography.body, color: colors.text },
    rowMeta: { ...typography.caption, color: colors.textMuted },
    categoryButton: { maxWidth: '38%', paddingVertical: spacing.sm },
    categoryText: { ...typography.caption, fontWeight: '700', textAlign: 'right' },
  });
