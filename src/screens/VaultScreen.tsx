import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, IconButton } from '../components/Button';
import { Chip } from '../components/Chip';
import { TextField } from '../components/Fields';
import { SettingsAvatarButton } from '../components/HeaderActions';
import { Avatar } from '../components/ListRow';
import { AppHeader, BottomSheet, Screen } from '../components/Screen';
import { useToast } from '../components/Toast';
import { Badge, Card, EmptyState } from '../components/UiPrimitives';
import { radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import {
  pickPolicyDocument,
  pickReceiptPhoto,
  shareLocalAttachment,
  type PickedLocalAsset,
} from '../services/attachmentService';
import type { Attachment, AttachmentType, LinkedEntityType } from '../types/domain';
import { confirmAction, showMessage } from '../utils/alerts';
import { filterByScope, formatShortDate } from '../utils/finance';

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
    deleteAttachment,
    getMemberLabel,
  } = useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();

  const [filterType, setFilterType] = useState<'all' | AttachmentType>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [attType, setAttType] = useState<AttachmentType>('policy');
  const [linkedType, setLinkedType] = useState<LinkedEntityType | 'none'>('none');
  const [linkedId, setLinkedId] = useState('');
  const [provider, setProvider] = useState('');
  const [policyNumber, setPolicyNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [pickedFile, setPickedFile] = useState<PickedLocalAsset | null>(null);
  const [submitted, setSubmitted] = useState(false);

  // D2: private items only in the owner's own scope. Vault has no scope
  // toggle of its own, so it follows the scope chosen on Home/Ledger;
  // Combined therefore hides both members' private items.
  const attachments = useMemo(() => filterByScope(allAttachments, scope), [allAttachments, scope]);
  const transactions = useMemo(() => filterByScope(allTransactions, scope), [allTransactions, scope]);
  const renewals = useMemo(() => filterByScope(allRenewals, scope), [allRenewals, scope]);
  const txMap = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);
  const renewalMap = useMemo(() => new Map(renewals.map((r) => [r.id, r])), [renewals]);
  const filtered = useMemo(
    () =>
      filterType === 'all' ? attachments : attachments.filter((a) => a.attachment_type === filterType),
    [attachments, filterType]
  );

  const openAddModal = useCallback(() => {
    setTitle('');
    setAttType('policy');
    setLinkedType('none');
    setLinkedId('');
    setProvider('');
    setPolicyNumber('');
    setNotes('');
    setPickedFile(null);
    setSubmitted(false);
    setAddOpen(true);
  }, []);

  // Centre-+ long-press "Add to Vault" (App.tsx) opens this sheet.
  const handledTokenRef = useRef(0);
  useEffect(() => {
    if (addRequestToken > 0 && addRequestToken !== handledTokenRef.current) {
      handledTokenRef.current = addRequestToken;
      openAddModal();
      onAddRequestHandled?.();
    }
  }, [addRequestToken, onAddRequestHandled, openAddModal]);

  const handlePickPhoto = async () => {
    try {
      const asset = await pickReceiptPhoto();
      if (asset) {
        setPickedFile(asset);
        if (!title.trim()) setTitle(asset.fileName.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      showMessage('Photo picker error', err instanceof Error ? err.message : 'Unable to pick photo.');
    }
  };

  const handlePickDocument = async () => {
    try {
      const asset = await pickPolicyDocument();
      if (asset) {
        setPickedFile(asset);
        if (!title.trim()) setTitle(asset.fileName.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      showMessage('Document picker error', err instanceof Error ? err.message : 'Unable to pick file.');
    }
  };

  const handleSave = async () => {
    setSubmitted(true);
    if (!title.trim()) return;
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
        created_by: prefs.active_member_key,
        visibility: 'shared',
      });
      setAddOpen(false);
      showToast({ message: 'Saved to Vault.' });
    } catch (err) {
      showMessage('Save failed', err instanceof Error ? err.message : 'Could not save vault item.');
    }
  };

  const handleOpenFile = async (item: Attachment) => {
    if (!item.local_file_uri) {
      showMessage(
        'No file attached',
        'This entry has details only. Add a new photo or PDF to store a copy on this device.'
      );
      return;
    }
    try {
      await shareLocalAttachment(item.local_file_uri, item.mime_type);
    } catch (err) {
      showMessage('Open failed', err instanceof Error ? err.message : 'Unable to open local file.');
    }
  };

  const handleDelete = (item: Attachment) => {
    confirmAction('Delete this vault entry?', `"${item.title}" will be removed.`, 'Delete', () => {
      void deleteAttachment(item.id);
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

  return (
    <Screen>
      <AppHeader
        title="Receipts & Policy Vault"
        subtitle="Policies and receipts, stored on this device"
        right={
          <View style={styles.headerActions}>
            <Button label="Add" icon="add" accessibilityLabel="Add to vault" onPress={openAddModal} />
            <SettingsAvatarButton onPress={onOpenSettings} />
          </View>
        }
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
        {FILTER_TYPES.map((t) => (
          <Chip
            key={t}
            label={t === 'all' ? 'All' : typeLabel(t)}
            selected={filterType === t}
            onPress={() => setFilterType(t)}
          />
        ))}
      </ScrollView>

      {filtered.length === 0 ? (
        <EmptyState
          title="Vault is empty"
          description="Store medical policies, term schedules, vehicle invoices, or receipt photos on this device."
          icon="folder-open-outline"
          ctaLabel="Add to Vault"
          onCtaPress={openAddModal}
        />
      ) : (
        filtered.map((item) => {
          const linkedLabel = getLinkedLabel(item);
          return (
            <Card key={item.id} style={styles.card}>
              <View style={styles.cardTop}>
                <View style={styles.iconCircle}>
                  <Ionicons
                    name={
                      item.attachment_type === 'policy'
                        ? 'document-lock-outline'
                        : item.attachment_type === 'invoice'
                          ? 'receipt-outline'
                          : item.attachment_type === 'receipt'
                            ? 'image-outline'
                            : 'create-outline'
                    }
                    size={20}
                    color={colors.primary}
                  />
                </View>
                <View style={styles.cardInfo}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <View style={styles.badgeRow}>
                    <Badge label={typeLabel(item.attachment_type)} />
                    <Badge
                      label={item.local_file_uri ? 'Saved on this device' : 'No file attached'}
                      color={item.local_file_uri ? colors.income : colors.textMuted}
                      backgroundColor={item.local_file_uri ? colors.incomeSoft : colors.cardElevated}
                    />
                  </View>
                </View>
                <View style={styles.ownerWrap}>
                  <Avatar
                    name={getMemberLabel(item.created_by)}
                    memberKey={item.created_by}
                    size={30}
                  />
                  <Text style={styles.ownerLabel}>{getMemberLabel(item.created_by)}</Text>
                </View>
              </View>
              {item.provider || item.policy_number ? (
                <Text style={styles.metaText}>
                  {[item.provider, item.policy_number ? `Ref: ${item.policy_number}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              ) : null}
              {item.file_name ? (
                <Text style={styles.metaText} numberOfLines={1}>
                  File: {item.file_name}
                </Text>
              ) : null}
              {linkedLabel ? <Text style={styles.linkedText}>{linkedLabel}</Text> : null}
              {item.notes ? <Text style={styles.metaText}>{item.notes}</Text> : null}
              <View style={styles.cardActions}>
                <Button
                  label={item.local_file_uri ? 'Open / Share' : 'No file attached'}
                  icon={item.local_file_uri ? 'share-outline' : 'information-circle-outline'}
                  variant="ghost"
                  accessibilityLabel={`${item.local_file_uri ? 'Open or share' : 'About'} ${item.title}`}
                  onPress={() => void handleOpenFile(item)}
                />
                <IconButton
                  icon="trash-outline"
                  label={`Delete ${item.title}`}
                  color={colors.textMuted}
                  onPress={() => handleDelete(item)}
                />
              </View>
            </Card>
          );
        })
      )}

      <BottomSheet visible={addOpen} title="Add to Vault" onClose={() => setAddOpen(false)}>
        <View style={styles.pickerRow}>
          <Button
            label="Attach Photo"
            icon="image-outline"
            variant="secondary"
            onPress={() => void handlePickPhoto()}
            style={styles.flex}
          />
          <Button
            label="Attach PDF / File"
            icon="document-outline"
            variant="secondary"
            onPress={() => void handlePickDocument()}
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
            <Chip key={t} label={typeLabel(t)} selected={attType === t} onPress={() => setAttType(t)} />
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
        <Button label="Save Vault Item" onPress={() => void handleSave()} />
      </BottomSheet>
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    ownerWrap: { alignItems: 'center', gap: 2 },
    ownerLabel: { ...typography.caption, color: colors.textMuted },
    filterRow: { gap: spacing.sm, paddingVertical: spacing.xs },
    card: { gap: spacing.sm },
    cardTop: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
    iconCircle: {
      width: 44,
      height: 44,
      borderRadius: radius.pill,
      backgroundColor: colors.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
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
