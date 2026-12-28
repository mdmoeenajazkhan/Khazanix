import { Ionicons } from '@expo/vector-icons';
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
import { SafeAreaView } from 'react-native-safe-area-context';

import { Badge, Card, EmptyState } from '../components/UiPrimitives';
import { theme } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import {
  pickPolicyDocument,
  pickReceiptPhoto,
  shareLocalAttachment,
  type PickedLocalAsset,
} from '../services/attachmentService';
import type { Attachment, AttachmentType, LinkedEntityType } from '../types/domain';
import { confirmAction, showMessage } from '../utils/alerts';
import { formatShortDate } from '../utils/finance';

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

export function VaultScreen() {
  const {
    attachments,
    transactions,
    renewals,
    prefs,
    createAttachment,
    deleteAttachment,
  } = useAppData();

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

  const txMap = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);
  const renewalMap = useMemo(() => new Map(renewals.map((r) => [r.id, r])), [renewals]);

  const filtered = useMemo(
    () =>
      filterType === 'all'
        ? attachments
        : attachments.filter((a) => a.attachment_type === filterType),
    [attachments, filterType]
  );

  const openAddModal = () => {
    setTitle('');
    setAttType('policy');
    setLinkedType('none');
    setLinkedId('');
    setProvider('');
    setPolicyNumber('');
    setNotes('');
    setPickedFile(null);
    setAddOpen(true);
  };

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
    if (!title.trim()) {
      showMessage('Missing title', 'Enter a title like "Health Policy PDF" or "Car Service Bill".');
      return;
    }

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
    } catch (err) {
      showMessage('Save failed', err instanceof Error ? err.message : 'Could not save vault item.');
    }
  };

  const handleOpenFile = async (item: Attachment) => {
    if (!item.local_file_uri) {
      showMessage(
        'Metadata entry',
        'No local file attached yet. Add a new photo or PDF to store a copy in the device Vault.'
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
    confirmAction(
      'Soft-delete vault entry?',
      `"${item.title}" metadata will be marked deleted (is_deleted = 1).`,
      'Delete',
      () => {
        void deleteAttachment(item.id);
      }
    );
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
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.headerBlock}>
        <View style={styles.topRow}>
          <View>
            <Text style={styles.heading}>Receipts & Policy Vault</Text>
            <Text style={styles.subheading}>Offline file references & policy metadata</Text>
          </View>
          <Pressable onPress={openAddModal} style={styles.addBtn}>
            <Ionicons name="add" size={18} color={theme.colors.background} />
            <Text style={styles.addBtnText}>Add</Text>
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {FILTER_TYPES.map((t) => (
            <Pressable
              key={t}
              onPress={() => setFilterType(t)}
              style={[styles.chip, filterType === t && styles.chipActive]}
            >
              <Text style={[styles.chipText, filterType === t && styles.chipTextActive]}>
                {t === 'all' ? 'All' : typeLabel(t)}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
        {filtered.length === 0 ? (
          <EmptyState
            title="Vault is empty"
            description="Store medical policies, term schedules, vehicle invoices, or receipt photos locally."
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
                      color={theme.colors.primary}
                    />
                  </View>
                  <View style={styles.cardInfo}>
                    <Text style={styles.cardTitle}>{item.title}</Text>
                    <View style={styles.badgeRow}>
                      <Badge
                        label={typeLabel(item.attachment_type)}
                        color={theme.colors.primary}
                        backgroundColor={theme.colors.primarySoft}
                      />
                      <Badge
                        label={item.local_file_uri ? 'Local File Saved' : 'Metadata Only'}
                        color={item.local_file_uri ? theme.colors.income : theme.colors.textMuted}
                        backgroundColor={
                          item.local_file_uri
                            ? theme.colors.incomeSoft
                            : theme.colors.cardElevated
                        }
                      />
                    </View>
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
                  <Text style={styles.fileNameText} numberOfLines={1}>
                    File: {item.file_name}
                  </Text>
                ) : null}
                {linkedLabel ? <Text style={styles.linkedText}>{linkedLabel}</Text> : null}
                {item.notes ? <Text style={styles.notesText}>{item.notes}</Text> : null}

                <View style={styles.cardActions}>
                  <Pressable onPress={() => handleOpenFile(item)} style={styles.openBtn}>
                    <Ionicons
                      name={item.local_file_uri ? 'share-outline' : 'information-circle-outline'}
                      size={15}
                      color={theme.colors.primary}
                    />
                    <Text style={styles.openBtnText}>
                      {item.local_file_uri ? 'Open / Share' : 'Metadata Info'}
                    </Text>
                  </Pressable>
                  <Pressable onPress={() => handleDelete(item)} hitSlop={8}>
                    <Ionicons name="trash-outline" size={17} color={theme.colors.textMuted} />
                  </Pressable>
                </View>
              </Card>
            );
          })
        )}
      </ScrollView>

      <Modal visible={addOpen} animationType="slide" transparent onRequestClose={() => setAddOpen(false)}>
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Add to Vault</Text>
              <Pressable onPress={() => setAddOpen(false)}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
              <View style={styles.pickerRow}>
                <Pressable style={styles.pickerBtn} onPress={handlePickPhoto}>
                  <Ionicons name="image-outline" size={18} color={theme.colors.primary} />
                  <Text style={styles.pickerBtnText}>Attach Photo</Text>
                </Pressable>
                <Pressable style={styles.pickerBtn} onPress={handlePickDocument}>
                  <Ionicons name="document-outline" size={18} color={theme.colors.primary} />
                  <Text style={styles.pickerBtnText}>Attach PDF / File</Text>
                </Pressable>
              </View>
              {pickedFile ? (
                <Text style={styles.pickedNotice}>Selected: {pickedFile.fileName}</Text>
              ) : null}

              <Text style={styles.label}>Title</Text>
              <TextInput
                style={styles.input}
                value={title}
                onChangeText={setTitle}
                placeholder="e.g., Term Life Policy Schedule"
                placeholderTextColor={theme.colors.textMuted}
              />

              <Text style={styles.label}>Document Type</Text>
              <View style={styles.chipsWrap}>
                {(['policy', 'receipt', 'invoice', 'note'] as AttachmentType[]).map((t) => (
                  <Pressable
                    key={t}
                    onPress={() => setAttType(t)}
                    style={[styles.chip, attType === t && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, attType === t && styles.chipTextActive]}>
                      {typeLabel(t)}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.label}>Link To (optional)</Text>
              <View style={styles.chipsWrap}>
                {(
                  [
                    { key: 'none', label: 'None' },
                    { key: 'renewal', label: 'Renewal' },
                    { key: 'transaction', label: 'Transaction' },
                  ] as const
                ).map((opt) => (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      setLinkedType(opt.key);
                      setLinkedId('');
                    }}
                    style={[styles.chip, linkedType === opt.key && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, linkedType === opt.key && styles.chipTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {linkedType === 'renewal' ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  {renewals.map((r) => (
                    <Pressable
                      key={r.id}
                      onPress={() => setLinkedId(r.id)}
                      style={[styles.chip, linkedId === r.id && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, linkedId === r.id && styles.chipTextActive]}>
                        {r.title}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}

              {linkedType === 'transaction' ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  {transactions.slice(0, 12).map((tx) => (
                    <Pressable
                      key={tx.id}
                      onPress={() => setLinkedId(tx.id)}
                      style={[styles.chip, linkedId === tx.id && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, linkedId === tx.id && styles.chipTextActive]}>
                        {tx.title}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}

              <Text style={styles.label}>Provider / Insurer (optional)</Text>
              <TextInput
                style={styles.input}
                value={provider}
                onChangeText={setProvider}
                placeholder="e.g., HDFC ERGO"
                placeholderTextColor={theme.colors.textMuted}
              />

              <Text style={styles.label}>Policy / Invoice Number (optional)</Text>
              <TextInput
                style={styles.input}
                value={policyNumber}
                onChangeText={setPolicyNumber}
                placeholder="e.g., MED-2026-0091"
                placeholderTextColor={theme.colors.textMuted}
              />

              <Text style={styles.label}>Notes (optional)</Text>
              <TextInput
                style={[styles.input, styles.notesInput]}
                value={notes}
                onChangeText={setNotes}
                placeholder="Claim helpline, nominee details, warranty note..."
                placeholderTextColor={theme.colors.textMuted}
                multiline
              />

              <Pressable style={styles.saveBtn} onPress={handleSave}>
                <Text style={styles.saveBtnText}>Save Vault Item</Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
  topRow: {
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
  filterRow: {
    gap: 8,
    paddingBottom: 2,
  },
  chip: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 6,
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
  list: {
    padding: theme.spacing.lg,
    paddingTop: theme.spacing.sm,
    paddingBottom: 40,
    gap: theme.spacing.sm,
  },
  card: {
    gap: 8,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardInfo: {
    flex: 1,
    gap: 4,
  },
  cardTitle: {
    color: theme.colors.text,
    fontSize: theme.fontSize.md,
    fontWeight: '700',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaText: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
  },
  fileNameText: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
  },
  linkedText: {
    color: theme.colors.primary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
  },
  notesText: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    lineHeight: 17,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(38, 52, 73, 0.7)',
  },
  openBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  openBtnText: {
    color: theme.colors.primary,
    fontSize: theme.fontSize.xs,
    fontWeight: '700',
  },
  backdrop: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    maxHeight: '90%',
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: theme.spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  sheetTitle: {
    color: theme.colors.text,
    fontSize: theme.fontSize.lg,
    fontWeight: '700',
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
  pickerRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  pickerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: theme.colors.primarySoft,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    borderRadius: theme.radius.md,
    paddingVertical: 11,
  },
  pickerBtnText: {
    color: theme.colors.primary,
    fontSize: theme.fontSize.xs,
    fontWeight: '700',
  },
  pickedNotice: {
    color: theme.colors.income,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
  },
  label: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
    marginTop: 4,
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
  notesInput: {
    minHeight: 68,
    textAlignVertical: 'top',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  saveBtn: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: theme.spacing.sm,
  },
  saveBtnText: {
    color: theme.colors.background,
    fontSize: theme.fontSize.md,
    fontWeight: '700',
  },
});
