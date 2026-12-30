import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, IconButton } from '../components/Button';
import { Chip, SegmentedControl } from '../components/Chip';
import { TextField } from '../components/Fields';
import { SettingsAvatarButton } from '../components/HeaderActions';
import { Avatar } from '../components/ListRow';
import { AppHeader, BottomSheet, Screen } from '../components/Screen';
import { WorkspaceSwitcher } from '../components/WorkspaceSwitcher';
import { useToast } from '../components/Toast';
import { Badge, Card, EmptyState, SectionHeader } from '../components/UiPrimitives';
import { radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import {
  pickPolicyDocument,
  pickReceiptPhoto,
  shareLocalAttachment,
  type PickedLocalAsset,
} from '../services/attachmentService';
import type { Attachment, AttachmentType, LinkedEntityType, Visibility } from '../types/domain';
import { showMessage } from '../utils/alerts';
import { daysUntilDate, filterByScope, formatShortDate, isImageAttachment, searchVaultItems } from '../utils/finance';
import { dateInputError } from '../utils/input';
import { expiringVaultItems } from '../utils/reminders';

const FILTER_TYPES: ('all' | AttachmentType)[] = ['all', 'policy', 'receipt', 'invoice', 'note'];

function typeLabel(t: AttachmentType): string {
  switch (t) {
    case 'policy':
      return 'Policy';
    case 'receipt':
      return 'Receipt';
    case 'invoice':
      return 'Invoice';
    case 'note':
      return 'Note';
  }
}

function typeIcon(t: AttachmentType): keyof typeof Ionicons.glyphMap {
  switch (t) {
    case 'policy':
      return 'document-lock-outline';
    case 'invoice':
      return 'receipt-outline';
    case 'receipt':
      return 'image-outline';
    case 'note':
      return 'create-outline';
  }
}

/**
 * Vault (UI-4, DESIGN §5.7): search, grid/list, photo thumbnails, detail
 * with in-app image preview and Attach for metadata-only items.
 * D2: follows current scope; Combined hides private items.
 */
export function VaultScreen({
  onOpenSettings,
  addRequestToken = 0,
  onAddRequestHandled,
}: {
  onOpenSettings: () => void;
  addRequestToken?: number;
  onAddRequestHandled?: () => void;
}) {
  const {
    attachments: allAttachments,
    transactions: allTransactions,
    renewals: allRenewals,
    scope,
    prefs,
    createAttachment,
    updateAttachment,
    deleteAttachment,
    restoreAttachment,
    canWriteActive,
    getMemberLabel, getMemberColor,
  } = useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();

  const [filterType, setFilterType] = useState<'all' | AttachmentType>('all');
  const [query, setQuery] = useState('');
  const [layout, setLayout] = useState<'list' | 'grid'>('list');
  const [selected, setSelected] = useState<Attachment | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [attType, setAttType] = useState<AttachmentType>('policy');
  const [linkedType, setLinkedType] = useState<LinkedEntityType | 'none'>('none');
  const [linkedId, setLinkedId] = useState('');
  const [provider, setProvider] = useState('');
  const [policyNumber, setPolicyNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('shared');
  const [pickedFile, setPickedFile] = useState<PickedLocalAsset | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const attachments = useMemo(() => filterByScope(allAttachments, scope), [allAttachments, scope]);
  const transactions = useMemo(() => filterByScope(allTransactions, scope), [allTransactions, scope]);
  const renewals = useMemo(() => filterByScope(allRenewals, scope), [allRenewals, scope]);
  const txMap = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);
  const renewalMap = useMemo(() => new Map(renewals.map((r) => [r.id, r])), [renewals]);
  const filtered = useMemo(() => {
    const byType =
      filterType === 'all' ? attachments : attachments.filter((a) => a.attachment_type === filterType);
    return searchVaultItems(byType, query);
  }, [attachments, filterType, query]);
  const expiring = useMemo(() => expiringVaultItems(attachments), [attachments]);
  const selectedLive = selected
    ? (attachments.find((a) => a.id === selected.id) ?? null)
    : null;

  const openAddModal = useCallback(() => {
    setTitle('');
    setAttType('policy');
    setLinkedType('none');
    setLinkedId('');
    setProvider('');
    setPolicyNumber('');
    setNotes('');
    setExpiryDate('');
    setVisibility('shared');
    setPickedFile(null);
    setSubmitted(false);
    setAddOpen(true);
  }, []);

  const handledTokenRef = useRef(0);
  useEffect(() => {
    if (addRequestToken > 0 && addRequestToken !== handledTokenRef.current) {
      handledTokenRef.current = addRequestToken;
      openAddModal();
      onAddRequestHandled?.();
    }
  }, [addRequestToken, onAddRequestHandled, openAddModal]);

  const pick = async (kind: 'photo' | 'document') => {
    try {
      const asset = kind === 'photo' ? await pickReceiptPhoto() : await pickPolicyDocument();
      if (asset) {
        setPickedFile(asset);
        if (!title.trim()) setTitle(asset.fileName.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      showMessage('Picker error', err instanceof Error ? err.message : 'Unable to pick file.');
    }
  };

  const handleSave = async () => {
    setSubmitted(true);
    if (!title.trim() || (expiryDate.trim() && dateInputError(expiryDate.trim()))) return;
    try {
      await createAttachment({
        title: title.trim(),
        attachment_type: attType,
        linked_entity_type: linkedType === 'none' ? null : linkedType,
        linked_entity_id: linkedType === 'none' ? null : linkedId || null,
        file_name: pickedFile?.fileName ?? null,
        mime_type: pickedFile?.mimeType ?? null,
        local_file_uri: pickedFile?.localUri ?? null,
        provider: provider.trim() || null,
        policy_number: policyNumber.trim() || null,
        notes: notes.trim() || null,
        expiry_date: expiryDate.trim() || null,
        created_by: prefs.active_member_id,
        visibility,
      });
      setAddOpen(false);
      showToast({ message: 'Saved to Vault.' });
    } catch (err) {
      showMessage('Save failed', err instanceof Error ? err.message : 'Could not save vault item.');
    }
  };

  const handleOpenFile = async (item: Attachment) => {
    if (!item.local_file_uri) return;
    try {
      await shareLocalAttachment(item.local_file_uri, item.mime_type);
    } catch (err) {
      showMessage('Open failed', err instanceof Error ? err.message : 'Unable to open local file.');
    }
  };

  const handleAttach = async (item: Attachment, kind: 'photo' | 'document') => {
    try {
      const asset = kind === 'photo' ? await pickReceiptPhoto() : await pickPolicyDocument();
      if (!asset) return;
      await updateAttachment({
        id: item.id,
        title: item.title,
        attachment_type: item.attachment_type,
        linked_entity_type: item.linked_entity_type,
        linked_entity_id: item.linked_entity_id,
        file_name: asset.fileName,
        mime_type: asset.mimeType,
        local_file_uri: asset.localUri,
        provider: item.provider,
        policy_number: item.policy_number,
        notes: item.notes,
        visibility: item.visibility,
      });
      showToast({ message: 'File attached.' });
    } catch (err) {
      showMessage('Attach failed', err instanceof Error ? err.message : 'Unable to attach file.');
    }
  };

  const handleDelete = async (item: Attachment) => {
    setSelected(null);
    await deleteAttachment(item.id);
    showToast({
      message: `Deleted “${item.title}”`,
      actionLabel: 'Undo',
      onAction: () => void restoreAttachment(item.id),
    });
  };

  const getLinkedLabel = (item: Attachment): string | null => {
    if (!item.linked_entity_type || !item.linked_entity_id) return null;
    if (item.linked_entity_type === 'renewal') {
      const r = renewalMap.get(item.linked_entity_id);
      return r ? `Renewal: ${r.title}` : null;
    }
    const tx = txMap.get(item.linked_entity_id);
    return tx ? `Ledger: ${tx.title} (${formatShortDate(tx.occurred_at)})` : null;
  };

  const renderThumb = (item: Attachment, size: 'list' | 'grid') =>
    isImageAttachment(item) && item.local_file_uri ? (
      <Image
        source={{ uri: item.local_file_uri }}
        style={size === 'grid' ? styles.gridThumb : styles.listThumb}
        resizeMode="cover"
        accessibilityLabel={`Photo for ${item.title}`}
      />
    ) : (
      <View style={[styles.iconCircle, size === 'grid' && styles.gridIcon]}>
        <Ionicons name={typeIcon(item.attachment_type)} size={20} color={colors.primary} />
      </View>
    );

  const renderBadges = (item: Attachment) => (
    <View style={styles.badgeRow}>
      <Badge label={typeLabel(item.attachment_type)} />
      <Badge
        label={item.local_file_uri ? 'Saved on this device' : 'No file attached'}
        color={item.local_file_uri ? colors.income : colors.textMuted}
        backgroundColor={item.local_file_uri ? colors.incomeSoft : colors.cardElevated}
      />
      {item.visibility === 'private' ? (
        <Badge label="Private" color={colors.textSecondary} backgroundColor={colors.surface} />
      ) : null}
      {item.is_sample === 1 ? (
        <Badge label="Sample" color={colors.warning} backgroundColor={colors.warningSoft} />
      ) : null}
    </View>
  );

  return (
    <Screen>
      <AppHeader
        title="Receipts & Policy Vault"
        subtitle="Policies and receipts, stored on this device"
        right={
          <View style={styles.headerActions}>
            <Button label="Add" icon="add" accessibilityLabel="Add to vault" disabled={!canWriteActive} onPress={openAddModal} />
            <SettingsAvatarButton onPress={onOpenSettings} />
          </View>
        }
      />
      <WorkspaceSwitcher />
      <TextField
        label="Search vault"
        value={query}
        onChangeText={setQuery}
        placeholder="Title, provider or policy number"
        accessibilityLabel="Search vault by title, provider or policy number"
      />
      <View style={styles.controlsRow}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
          style={styles.flex}
        >
          {FILTER_TYPES.map((t) => (
            <Chip
              key={t}
              label={t === 'all' ? 'All' : typeLabel(t)}
              selected={filterType === t}
              accessibilityLabel={`Show ${t === 'all' ? 'all' : typeLabel(t)} items`}
              onPress={() => setFilterType(t)}
            />
          ))}
        </ScrollView>
        <SegmentedControl
          accessibilityLabel="Vault layout"
          options={[
            { key: 'list', label: 'List' },
            { key: 'grid', label: 'Grid' },
          ]}
          value={layout}
          onChange={setLayout}
        />
      </View>

      {expiring.length > 0 ? (
        <Card style={styles.card}>
          <SectionHeader title="Expiring soon" subtitle="Documents ending in the next 60 days" />
          {expiring.map(({ attachment: item, daysUntilExpiry }) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.title}, expires ${item.expiry_date ? formatShortDate(item.expiry_date) : ''}`}
              onPress={() => setSelected(item)}
              style={({ pressed }) => pressed && styles.pressed}
            >
              <Text style={styles.cardTitle}>{item.title}</Text>
              <Text style={styles.metaText}>
                {daysUntilExpiry < 0
                  ? `Expired ${Math.abs(daysUntilExpiry)}d ago`
                  : daysUntilExpiry === 0
                    ? 'Expires today'
                    : `Expires in ${daysUntilExpiry}d`}
                {item.expiry_date ? ` · ${formatShortDate(item.expiry_date)}` : ''}
                {getLinkedLabel(item) ? ` · ${getLinkedLabel(item)}` : ''}
              </Text>
            </Pressable>
          ))}
        </Card>
      ) : null}

      {filtered.length === 0 ? (
        <EmptyState
          title={attachments.length === 0 ? 'Vault is empty' : 'Nothing matches'}
          description={
            attachments.length === 0
              ? 'Store medical policies, term schedules, vehicle invoices, or receipt photos on this device.'
              : 'Try a different search or filter.'
          }
          icon="folder-open-outline"
          ctaLabel={attachments.length === 0 ? 'Add to Vault' : 'Clear search'}
          onCtaPress={attachments.length === 0 ? openAddModal : () => { setQuery(''); setFilterType('all'); }}
        />
      ) : layout === 'grid' ? (
        <View style={styles.grid}>
          {filtered.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.title}`}
              onPress={() => setSelected(item)}
              style={({ pressed }) => [styles.gridCell, pressed && styles.pressed]}
            >
              {renderThumb(item, 'grid')}
              <Text style={styles.gridTitle} numberOfLines={2}>{item.title}</Text>
              <Text style={styles.metaText}>{typeLabel(item.attachment_type)}</Text>
              {!item.local_file_uri ? (
                <Text style={styles.metaText}>No file attached</Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : (
        filtered.map((item) => {
          const linkedLabel = getLinkedLabel(item);
          return (
            <Card key={item.id} style={styles.card}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${item.title}`}
                onPress={() => setSelected(item)}
                style={({ pressed }) => [styles.cardTop, pressed && styles.pressed]}
              >
                {renderThumb(item, 'list')}
                <View style={styles.cardInfo}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  {renderBadges(item)}
                </View>
                <View style={styles.ownerWrap}>
                  <Avatar name={getMemberLabel(item.created_by)} color={getMemberColor(item.created_by)} size={30} />
                  <Text style={styles.ownerLabel}>{getMemberLabel(item.created_by)}</Text>
                </View>
              </Pressable>
              {item.provider || item.policy_number ? (
                <Text style={styles.metaText}>
                  {[item.provider, item.policy_number ? `Ref: ${item.policy_number}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              ) : null}
              {item.expiry_date ? (
                <Text style={styles.metaText}>
                  Expires {formatShortDate(item.expiry_date)}
                  {daysUntilDate(item.expiry_date) < 0 ? ' (expired)' : ''}
                </Text>
              ) : null}
              {linkedLabel ? <Text style={styles.linkedText}>{linkedLabel}</Text> : null}
              <View style={styles.cardActions}>
                {item.local_file_uri ? (
                  <Button
                    label="Open / Share"
                    icon="share-outline"
                    variant="ghost"
                    accessibilityLabel={`Open or share ${item.title}`}
                    onPress={() => void handleOpenFile(item)}
                  />
                ) : (
                  <Button
                    label="Attach file"
                    icon="attach-outline"
                    variant="ghost"
                    disabled={!canWriteActive}
                    accessibilityLabel={`Attach a file to ${item.title}`}
                    onPress={() => setSelected(item)}
                  />
                )}
                {canWriteActive ? (
                  <IconButton
                    icon="trash-outline"
                    label={`Delete ${item.title}`}
                    color={colors.textMuted}
                    onPress={() => void handleDelete(item)}
                  />
                ) : null}
              </View>
            </Card>
          );
        })
      )}

      <BottomSheet
        visible={Boolean(selectedLive)}
        title={selectedLive?.title ?? 'Vault item'}
        onClose={() => setSelected(null)}
      >
        {selectedLive ? (
          <>
            {isImageAttachment(selectedLive) && selectedLive.local_file_uri ? (
              <Image
                source={{ uri: selectedLive.local_file_uri }}
                style={styles.preview}
                resizeMode="contain"
                accessibilityLabel={`Preview of ${selectedLive.title}`}
              />
            ) : null}
            {renderBadges(selectedLive)}
            <View style={styles.ownerRow}>
              <Avatar
                name={getMemberLabel(selectedLive.created_by)}
                color={getMemberColor(selectedLive.created_by)}
                size={32}
              />
              <Text style={styles.metaText}>
                Added by {getMemberLabel(selectedLive.created_by)} ·{' '}
                {selectedLive.visibility === 'private' ? 'Private' : 'Shared'}
              </Text>
            </View>
            {selectedLive.provider ? (
              <Text style={styles.metaText}>Provider: {selectedLive.provider}</Text>
            ) : null}
            {selectedLive.policy_number ? (
              <Text style={styles.metaText}>Policy / Ref: {selectedLive.policy_number}</Text>
            ) : null}
            {selectedLive.expiry_date ? (
              <Text style={styles.metaText}>
                Expires: {formatShortDate(selectedLive.expiry_date)}
                {daysUntilDate(selectedLive.expiry_date) < 0 ? ' (expired)' : ''}
              </Text>
            ) : null}
            {selectedLive.file_name ? (
              <Text style={styles.metaText}>File: {selectedLive.file_name}</Text>
            ) : null}
            {getLinkedLabel(selectedLive) ? (
              <Text style={styles.linkedText}>{getLinkedLabel(selectedLive)}</Text>
            ) : null}
            {selectedLive.notes ? <Text style={styles.metaText}>{selectedLive.notes}</Text> : null}
            {!selectedLive.local_file_uri ? (
              <>
                <Text style={styles.metaText}>
                  No file attached yet — this entry has details only. Attach a photo or PDF to
                  keep a copy on this device.
                </Text>
                <View style={styles.pickerRow}>
                  <Button
                    label="Attach photo"
                    icon="image-outline"
                    variant="secondary"
                    accessibilityLabel={`Attach a photo to ${selectedLive.title}`}
                    onPress={() => void handleAttach(selectedLive, 'photo')}
                    style={styles.flex}
                  />
                  <Button
                    label="Attach PDF"
                    icon="document-outline"
                    variant="secondary"
                    accessibilityLabel={`Attach a PDF to ${selectedLive.title}`}
                    onPress={() => void handleAttach(selectedLive, 'document')}
                    style={styles.flex}
                  />
                </View>
              </>
            ) : (
              <Button
                label="Open / Share file"
                icon="share-outline"
                accessibilityLabel={`Open or share ${selectedLive.title}`}
                onPress={() => void handleOpenFile(selectedLive)}
              />
            )}
            <Button
              label="Delete"
              variant="danger"
              icon="trash-outline"
              disabled={!canWriteActive}
              accessibilityLabel={`Delete ${selectedLive.title}`}
              onPress={() => void handleDelete(selectedLive)}
            />
          </>
        ) : null}
      </BottomSheet>

      <BottomSheet visible={addOpen} title="Add to Vault" onClose={() => setAddOpen(false)}>
        <View style={styles.pickerRow}>
          <Button
            label="Attach Photo"
            icon="image-outline"
            variant="secondary"
            onPress={() => void pick('photo')}
            style={styles.flex}
          />
          <Button
            label="Attach PDF / File"
            icon="document-outline"
            variant="secondary"
            onPress={() => void pick('document')}
            style={styles.flex}
          />
        </View>
        {pickedFile ? <Text style={styles.pickedNotice}>Selected: {pickedFile.fileName}</Text> : null}
        <TextField
          label="Title"
          value={title}
          onChangeText={setTitle}
          placeholder="e.g., Term Life Policy Schedule"
          error={
            submitted && !title.trim()
              ? 'Enter a title like "Health Policy PDF" or "Car Service Bill".'
              : null
          }
        />
        <Text style={styles.groupLabel}>Document Type</Text>
        <View style={styles.chipsWrap}>
          {(['policy', 'receipt', 'invoice', 'note'] as AttachmentType[]).map((t) => (
            <Chip
              key={t}
              label={typeLabel(t)}
              selected={attType === t}
              accessibilityLabel={`Type ${typeLabel(t)}`}
              onPress={() => setAttType(t)}
            />
          ))}
        </View>
        <Text style={styles.groupLabel}>Link To (optional)</Text>
        <View style={styles.chipsWrap}>
          {(
            [
              { key: 'none', label: 'None' },
              { key: 'renewal', label: 'Renewal' },
              { key: 'transaction', label: 'Transaction' },
            ] as const
          ).map((opt) => (
            <Chip
              key={opt.key}
              label={opt.label}
              selected={linkedType === opt.key}
              accessibilityLabel={`Link to ${opt.label}`}
              onPress={() => {
                setLinkedType(opt.key);
                setLinkedId('');
              }}
            />
          ))}
        </View>
        {linkedType === 'renewal' ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
            {renewals.map((r) => (
              <Chip key={r.id} label={r.title} selected={linkedId === r.id} onPress={() => setLinkedId(r.id)} />
            ))}
          </ScrollView>
        ) : null}
        {linkedType === 'transaction' ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
            {transactions.slice(0, 12).map((tx) => (
              <Chip key={tx.id} label={tx.title} selected={linkedId === tx.id} onPress={() => setLinkedId(tx.id)} />
            ))}
          </ScrollView>
        ) : null}
        <TextField label="Provider / Insurer (optional)" value={provider} onChangeText={setProvider} placeholder="e.g., HDFC ERGO" />
        <TextField
          label="Policy / Invoice Number (optional)"
          value={policyNumber}
          onChangeText={setPolicyNumber}
          placeholder="e.g., MED-2026-0091"
        />
        <TextField
          label="Notes (optional)"
          value={notes}
          onChangeText={setNotes}
          placeholder="Claim helpline, nominee details, warranty note..."
          multiline
        />
        <TextField
          label="Expiry date (optional, YYYY-MM-DD)"
          value={expiryDate}
          onChangeText={setExpiryDate}
          placeholder="e.g., 2027-01-14"
          error={
            submitted && expiryDate.trim() && dateInputError(expiryDate.trim())
              ? 'Use a real date like 2027-01-14, or leave blank.'
              : null
          }
        />
        <Text style={styles.groupLabel}>Who can see this</Text>
        <SegmentedControl
          accessibilityLabel="Vault item visibility"
          options={[
            { key: 'shared', label: 'Shared' },
            { key: 'private', label: 'Private' },
          ]}
          value={visibility}
          onChange={setVisibility}
        />
        <Button label="Save Vault Item" onPress={() => void handleSave()} />
      </BottomSheet>
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    pressed: { opacity: 0.75 },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    controlsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    ownerWrap: { alignItems: 'center', gap: 2 },
    ownerLabel: { ...typography.caption, color: colors.textMuted },
    ownerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    filterRow: { gap: spacing.sm, paddingVertical: spacing.xs },
    card: { gap: spacing.sm },
    cardTop: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', minHeight: 44 },
    iconCircle: {
      width: 44,
      height: 44,
      borderRadius: radius.pill,
      backgroundColor: colors.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    listThumb: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.surface },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
    gridCell: {
      width: '47%',
      minHeight: 44,
      gap: spacing.xs,
      padding: spacing.md,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    gridThumb: { width: '100%', aspectRatio: 4 / 3, borderRadius: radius.md, backgroundColor: colors.surface },
    gridIcon: { alignSelf: 'flex-start' },
    gridTitle: { ...typography.bodyStrong, color: colors.text },
    preview: {
      width: '100%',
      aspectRatio: 4 / 3,
      borderRadius: radius.md,
      backgroundColor: colors.surface,
    },
    cardInfo: { flex: 1, gap: 6 },
    cardTitle: { ...typography.bodyStrong, color: colors.text },
    badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    metaText: { ...typography.body, color: colors.textSecondary },
    linkedText: { ...typography.caption, color: colors.info, fontWeight: '600' },
    cardActions: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    pickerRow: { flexDirection: 'row', gap: spacing.sm },
    pickedNotice: { ...typography.caption, color: colors.income, fontWeight: '600' },
    groupLabel: { ...typography.label, color: colors.textSecondary },
    chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  });
