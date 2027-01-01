import { useEffect, useState } from 'react';
import { Linking, Platform, StyleSheet, Switch, Text, View } from 'react-native';

import { AccountFormSheet } from '../components/AccountFormSheet';
import { ImportSheet } from '../components/ImportSheet';
import { MemberFormSheet } from '../components/MemberFormSheet';
import {
  CreateWorkspaceSheet,
  RenameWorkspaceSheet,
} from '../components/WorkspaceSheets';
import { Button, IconButton } from '../components/Button';
import { Chip, SegmentedControl } from '../components/Chip';
import { TextField } from '../components/Fields';
import { Avatar, ListRow, RowChevron } from '../components/ListRow';
import { AppHeader, BottomSheet, Screen } from '../components/Screen';
import { useToast } from '../components/Toast';
import { Badge, Card, SectionHeader } from '../components/UiPrimitives';
import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import {
  decryptPickedBackup,
  exportEncryptedBackup,
  exportJsonBackup,
  exportTransactionsCsv,
  pickBackupFile,
  type PickedBackup,
} from '../services/backupService';
import {
  backupRecordCounts,
  lastBackupStatus,
  passwordHint,
} from '../utils/encryptedBackup';
import {
  getBiometricStatus,
  promptBiometricAuth,
  type BiometricStatus,
} from '../services/biometricService';
import {
  getReminderPermission,
  requestReminderPermission,
  type ReminderPermission,
} from '../services/reminderService';
import { getSupabaseSyncReadiness } from '../services/supabaseConfig';
import { CURRENCY_OPTIONS, type Household, type HouseholdMember, type ThemePreference } from '../types/domain';
import { MEMBER_RETENTION_COPY, memberProfileSummary, roleLabel } from '../utils/members';
import { auditEntryText } from '../utils/audit';
import { CAPABILITY_REASONS } from '../utils/capabilities';
import { workspaceTypeLabel } from '../utils/workspaces';
import { confirmAction, showMessage } from '../utils/alerts';

export function SettingsScreen({ onBack }: { onBack?: () => void }) {
  const {
    household,
    members,
    allMembers,
    activeMember,
    canWriteActive,
    canManageMembersActive,
    can,
    auditLog,
    getMemberLabel,
    recordExport,
    accounts,
    currencySymbol,
    snapshot,
    fullSnapshot,
    workspaces,
    activeWorkspace,
    canManageWorkspaceActive,
    isArchivedWorkspace: workspaceArchived,
    switchWorkspace,
    archiveWorkspace,
    restoreWorkspace,
    prefs,
    hasSampleData,
    currencyCode,
    updateHousehold,
    removeMember,
    deactivateMember,
    reactivateMember,
    leaveWorkspace,
    transferOwnership,
    updatePreferences,
    loadSampleData,
    clearSampleData,
    importBackup,
  } = useAppData();
  const { colors, preference, setPreference } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();

  const [householdNameDraft, setHouseholdNameDraft] = useState<string | null>(null);
  const [memberForm, setMemberForm] = useState<{ member: HouseholdMember | null } | null>(null);
  const [biometricStatus, setBiometricStatus] = useState<BiometricStatus>({
    available: false,
    enrolled: false,
    label: 'Checking...',
  });
  const [busy, setBusy] = useState(false);
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportPasswordOpen, setExportPasswordOpen] = useState(false);
  const [exportPassword, setExportPassword] = useState('');
  const [exportPasswordConfirm, setExportPasswordConfirm] = useState('');
  const [pendingImport, setPendingImport] = useState<PickedBackup | null>(null);
  const [importPassword, setImportPassword] = useState('');
  const [reminderPermission, setReminderPermission] = useState<ReminderPermission>('undetermined');
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Household | null>(null);
  const [backupScope, setBackupScope] = useState<'all' | 'workspace'>('all');
  const supabaseStatus = getSupabaseSyncReadiness();

  const householdName = householdNameDraft ?? household?.name ?? 'Our Family Finance';

  useEffect(() => {
    let active = true;
    void getBiometricStatus().then((status) => {
      if (active) setBiometricStatus(status);
    });
    void getReminderPermission().then((status) => {
      if (active) setReminderPermission(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveProfile = async () => {
    try {
      await updateHousehold({ name: householdName.trim() || 'Our Family Finance' });
      setHouseholdNameDraft(null);
      showToast({ message: 'Household saved on this device.' });
    } catch (err) {
      showMessage('Save failed', err instanceof Error ? err.message : 'Unable to save household.');
    }
  };

  const lifecycle = (
    _member: HouseholdMember,
    title: string,
    body: string,
    confirmLabel: string,
    run: () => Promise<void>,
    done: string
  ) => {
    confirmAction(title, body, confirmLabel, () => {
      void run()
        .then(() => showToast({ message: done }))
        .catch((err: unknown) =>
          showMessage('Could not do that', err instanceof Error ? err.message : 'Please try again.')
        );
    });
  };

  const handleRemoveMember = (member: HouseholdMember) =>
    lifecycle(
      member,
      `Remove ${member.display_name}?`,
      `They will no longer appear as a member or a view here. ${MEMBER_RETENTION_COPY}`,
      'Remove member',
      () => removeMember(member.id),
      `${member.display_name} removed. Their entries stay, with their name.`
    );

  const handleToggleReminders = async (next: boolean) => {
    if (!next) {
      await updatePreferences({ reminders_enabled: false });
      showToast({ message: 'Renewal reminders off. Due dates still show in the app.' });
      return;
    }
    const permission = await requestReminderPermission();
    setReminderPermission(permission);
    if (permission === 'granted') {
      await updatePreferences({ reminders_enabled: true });
      showToast({ message: 'Reminders on — scheduled on this phone, 30/7/1 days before due.' });
    } else {
      showMessage(
        'Notifications not allowed',
        permission === 'unsupported'
          ? 'Reminders need the Android or iOS app. Due dates still show on Home and Renewals.'
          : 'Khazanix cannot send reminders without notification permission. Due dates still show on Home and Renewals; you can allow notifications in your phone Settings.'
      );
    }
  };

  const handleToggleBiometric = async (next: boolean) => {
    if (!next) {
      await updatePreferences({ biometric_lock_enabled: false });
      return;
    }
    if (!biometricStatus.available || !biometricStatus.enrolled) {
      showMessage(
        'Biometrics unavailable',
        `${biometricStatus.label} is not set up on this device yet. You can enable the app lock later once biometrics are enrolled.`
      );
      return;
    }
    const auth = await promptBiometricAuth(`Enable ${biometricStatus.label} Lock`);
    if (auth.success) {
      await updatePreferences({ biometric_lock_enabled: true });
      showToast({ message: `App lock on. Khazanix will ask for ${biometricStatus.label} on launch.` });
    } else {
      showMessage('Not enabled', auth.error ?? 'Authentication was cancelled.');
    }
  };

  const markBackupExported = async () => {
    await updatePreferences({ last_backup_at: new Date().toISOString() });
  };

  const doExportJson = async () => {
    try {
      setBusy(true);
      await recordExport(backupScope === 'all' ? 'all workspaces, plain' : 'one workspace, plain');
      const res = await exportJsonBackup(fullSnapshot, '0.2.0', backupScope, household?.id);
      await markBackupExported();
      showToast({
        message: res.shared
          ? `Backup ${res.fileName} ready to save or share.`
          : `Backup ${res.fileName} saved.`,
      });
    } catch (err) {
      showMessage('Export failed', err instanceof Error ? err.message : 'Could not export backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportJson = () => {
    confirmAction(
      'This backup file is not encrypted',
      'Anyone with the file can read your household finance records. The encrypted backup above is safer. Store this one somewhere private.',
      'Export anyway',
      () => void doExportJson(),
      false
    );
  };

  const handleExportEncrypted = async () => {
    if (!exportPassword) {
      showMessage('Choose a password', 'This backup can only be opened with its password.');
      return;
    }
    if (exportPassword !== exportPasswordConfirm) {
      showMessage('Passwords do not match', 'Type the same password twice.');
      return;
    }
    try {
      setBusy(true);
      await recordExport(backupScope === 'all' ? 'all workspaces, encrypted' : 'one workspace, encrypted');
      const res = await exportEncryptedBackup(fullSnapshot, exportPassword, '0.2.0', backupScope, household?.id);
      await markBackupExported();
      setExportPassword('');
      setExportPasswordConfirm('');
      setExportPasswordOpen(false);
      showToast({
        message: res.shared
          ? `Encrypted backup ${res.fileName} ready to save or share.`
          : `Encrypted backup ${res.fileName} saved.`,
      });
    } catch (err) {
      showMessage('Export failed', err instanceof Error ? err.message : 'Could not export backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      setBusy(true);
      await recordExport('transactions CSV');
      const res = await exportTransactionsCsv(snapshot);
      showToast({
        message: res.shared
          ? `Spreadsheet ${res.fileName} ready to save or share.`
          : `Spreadsheet ${res.fileName} saved.`,
      });
    } catch (err) {
      showMessage('Export failed', err instanceof Error ? err.message : 'Could not export CSV.');
    } finally {
      setBusy(false);
    }
  };

  const finishImport = async (payload: Parameters<typeof importBackup>[0]) => {
    const counts = backupRecordCounts(payload);
    const result = await importBackup(payload);
    showMessage(
      'Backup imported',
      `${result.mergedCount} newer records merged. This backup held ${counts.summary || 'no active records'}. Vault document files are not inside backups — only their details; keep the original files safe.`
    );
  };

  const handleImportJson = async () => {
    try {
      setBusy(true);
      const picked = await pickBackupFile();
      if (!picked) return;
      if (picked.kind === 'encrypted') {
        setImportPassword('');
        setPendingImport(picked);
        return;
      }
      confirmAction(
        'This backup is not encrypted',
        'Older backups were stored as plain files. Import it anyway? Newer records win.',
        'Import backup',
        () => {
          void finishImport(picked.payload).catch((err: unknown) =>
            showMessage('Import failed', err instanceof Error ? err.message : 'Invalid backup file.')
          );
        },
        false
      );
    } catch (err) {
      showMessage('Import failed', err instanceof Error ? err.message : 'Invalid backup file.');
    } finally {
      setBusy(false);
    }
  };

  const handleDecryptImport = async () => {
    if (!pendingImport || pendingImport.kind !== 'encrypted') return;
    try {
      setBusy(true);
      const payload = await decryptPickedBackup(pendingImport.envelope, importPassword);
      setPendingImport(null);
      setImportPassword('');
      await finishImport(payload);
    } catch (err) {
      showMessage('Import failed', err instanceof Error ? err.message : 'Could not open this backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveWorkspace = (workspace: Household) => {
    confirmAction(
      `Archive ${workspace.name}?`,
      'It becomes read-only and its reminders stop. Nothing is deleted — you can restore it here any time.',
      'Archive workspace',
      () => {
        void archiveWorkspace(workspace.id)
          .then(() => showToast({ message: `${workspace.name} archived (read-only).` }))
          .catch((err: unknown) =>
            showMessage(
              'Archive failed',
              err instanceof Error ? err.message : 'Unable to archive workspace.'
            )
          );
      }
    );
  };

  const handleClearSample = () => {
    confirmAction(
      'Clear sample data?',
      `Removes demo transactions, renewals, sample vault records and the sample accounts from ${household?.name ?? 'this workspace'} only. Your own accounts, entries and categories stay, and other workspaces are untouched.`, 
      'Clear Sample Data',
      () => {
        void clearSampleData().then(() => {
          showToast({ message: 'Sample data cleared. Ready for real entries.' });
        });
      }
    );
  };

  return (
    <Screen>
      <AppHeader
        title="Settings"
        subtitle="Stored on this device"
        left={
          onBack ? (
            <IconButton icon="chevron-back" label="Back" onPress={onBack} />
          ) : undefined
        }
      />

      <SectionHeader
        title="Workspaces"
        subtitle="Separate ledgers — Home, Parents, Flat, Company"
      />
      <Card style={styles.card}>
        {workspaces.map((workspace) => {
          const isActive = workspace.id === activeWorkspace?.id;
          const archived = workspace.status === 'archived';
          return (
            <View key={workspace.id} style={styles.memberBlock}>
              <ListRow
                title={workspace.name}
                subtitle={`${workspaceTypeLabel(workspace.workspace_type)}${archived ? ' · archived (read-only)' : ''}${isActive ? ' · showing now' : ''}`}
                trailing={
                  isActive ? (
                    <Badge
                      label="Current"
                      color={colors.primary}
                      backgroundColor={colors.primarySoft}
                    />
                  ) : undefined
                }
              />
              <View style={styles.memberActions}>
                {!isActive ? (
                  <Button
                    label="Switch"
                    variant="ghost"
                    accessibilityLabel={`Switch to ${workspace.name}`}
                    onPress={() => {
                      void switchWorkspace(workspace.id)
                        .then(() =>
                          showToast({ message: `Now showing ${workspace.name}.` })
                        )
                        .catch((err: unknown) =>
                          showMessage(
                            'Switch failed',
                            err instanceof Error ? err.message : 'Unable to switch.'
                          )
                        );
                    }}
                  />
                ) : null}
                {!archived ? (
                  <Button
                    label="Rename"
                    variant="ghost"
                    accessibilityLabel={`Rename ${workspace.name}`}
                    onPress={() => setRenameTarget(workspace)}
                  />
                ) : null}
                {archived ? (
                  <Button
                    label="Restore"
                    variant="ghost"
                    accessibilityLabel={`Restore ${workspace.name}`}
                    onPress={() => {
                      void restoreWorkspace(workspace.id)
                        .then(() =>
                          showToast({ message: `${workspace.name} restored.` })
                        )
                        .catch((err: unknown) =>
                          showMessage(
                            'Restore failed',
                            err instanceof Error ? err.message : 'Unable to restore.'
                          )
                        );
                    }}
                  />
                ) : (
                  <Button
                    label="Archive"
                    variant="ghost"
                    accessibilityLabel={`Archive ${workspace.name}`}
                    onPress={() => handleArchiveWorkspace(workspace)}
                  />
                )}
              </View>
            </View>
          );
        })}
        {canManageWorkspaceActive && !workspaceArchived ? (
          <Button
            label="Add workspace"
            icon="add"
            variant="secondary"
            accessibilityLabel="Add a workspace"
            onPress={() => setCreateWorkspaceOpen(true)}
          />
        ) : (
          <Text style={styles.actionDesc}>
            Only the owner or an admin of the current workspace can add a workspace.
          </Text>
        )}
        <Text style={styles.actionDesc}>
          Each workspace has its own members, accounts, entries, budgets and vault.
          Nothing mixes between them. The same person can be owner in one and viewer
          in another. Archiving makes a workspace read-only; it never deletes history.
        </Text>
      </Card>

      <SectionHeader
        title={household?.workspace_type === 'company' ? 'Company' : household?.workspace_type === 'group' ? 'Group' : 'Household'}
        subtitle={household ? `Settings for ${household.name}` : undefined}
      />
      <Card style={styles.card}>
        <View style={styles.memberRow}>
          {members.slice(0, 4).map((member) => (
            <Avatar key={member.id} name={member.display_name} color={member.color} />
          ))}
          <Text style={styles.actionDesc}>{householdName}</Text>
        </View>
        <TextField label="Workspace name" value={householdName} onChangeText={setHouseholdNameDraft} />
        <Text style={styles.groupLabel}>Display currency</Text>
        <View style={styles.chipsWrap}>
          {CURRENCY_OPTIONS.map((opt) => (
            <Chip
              key={opt.code}
              label={`${opt.symbol} ${opt.code}`}
              selected={opt.code === currencyCode}
              accessibilityLabel={`Display currency ${opt.code}`}
              onPress={() => {
                void updateHousehold({ currency_code: opt.code, currency_symbol: opt.symbol });
                showToast({ message: `Currency set to ${opt.code}.` });
              }}
            />
          ))}
        </View>
        <Button label="Save" disabled={!canManageWorkspaceActive || workspaceArchived} onPress={() => void handleSaveProfile()} />
        <Text style={styles.groupLabel}>Accounts</Text>
        {accounts.length === 0 ? (
          <Text style={styles.actionDesc}>No accounts yet. Add your bank, card, UPI or cash.</Text>
        ) : (
          accounts.map((acc) => (
            <ListRow
              key={acc.id}
              title={acc.name}
              subtitle={`${acc.type.replace('_', ' ')} · opening ${currencySymbol}${Math.abs(acc.opening_balance).toLocaleString('en-IN')}`}
              trailing={
                acc.is_sample === 1 ? (
                  <Badge label="Sample" color={colors.warning} backgroundColor={colors.warningSoft} />
                ) : undefined
              }
            />
          ))
        )}
        <Button
          label="Add account"
          icon="add"
          variant="secondary"
          accessibilityLabel="Add an account"
          disabled={!canWriteActive}
          onPress={() => setAccountFormOpen(true)}
        />
        {!canWriteActive && activeMember ? (
          <Text style={styles.actionDesc}>
            {activeMember.display_name} is a viewer and cannot add accounts or entries.
          </Text>
        ) : null}
      </Card>

      <SectionHeader
        title="Members"
        subtitle={`People in ${household?.name ?? 'this workspace'} on this device`}
      />
      <Card style={styles.card}>
        {allMembers.map((member) => {
          const isActive = activeMember?.id === member.id;
          return (
            <View key={member.id} style={styles.memberBlock}>
              <ListRow
                leading={<Avatar name={member.display_name} color={member.color} />}
                title={member.display_name}
                subtitle={[
                  memberProfileSummary(member),
                  member.submits_to_member_id
                    ? `submits to ${getMemberLabel(member.submits_to_member_id)}`
                    : null,
                  isActive ? 'active now' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                trailing={
                  <Badge
                    label={roleLabel(member.role)}
                    color={colors.primary}
                    backgroundColor={colors.primarySoft}
                  />
                }
              />
              <View style={styles.memberActions}>
                {!isActive && member.status === 'active' ? (
                  <Button
                    label="Use as active"
                    variant="ghost"
                    accessibilityLabel={`Use ${member.display_name} as the active member`}
                    onPress={() => {
                      void updatePreferences({ active_member_id: member.id });
                      showToast({ message: `${member.display_name} is now the active member.` });
                    }}
                  />
                ) : null}
                {canManageMembersActive && member.status === 'active' ? (
                  <Button
                    label="Edit"
                    variant="ghost"
                    accessibilityLabel={`Edit ${member.display_name}`}
                    onPress={() => setMemberForm({ member })}
                  />
                ) : null}
                {canManageMembersActive && member.status === 'active' && member.role !== 'owner' ? (
                  <Button
                    label="Mark inactive"
                    variant="ghost"
                    accessibilityLabel={`Mark ${member.display_name} inactive`}
                    onPress={() =>
                      lifecycle(
                        member,
                        `Mark ${member.display_name} inactive?`,
                        'They stay in the history with their entries, but will not appear for new entries or views. You can bring them back any time.',
                        'Mark inactive',
                        () => deactivateMember(member.id),
                        `${member.display_name} is now inactive.`
                      )
                    }
                  />
                ) : null}
                {canManageMembersActive && member.status !== 'active' ? (
                  <Button
                    label="Bring back"
                    variant="ghost"
                    accessibilityLabel={`Bring ${member.display_name} back as active`}
                    onPress={() =>
                      lifecycle(
                        member,
                        `Bring ${member.display_name} back?`,
                        'They become an active member again, with the same role and history.',
                        'Bring back',
                        () => reactivateMember(member.id),
                        `${member.display_name} is active again.`
                      )
                    }
                  />
                ) : null}
                {activeMember?.role === 'owner' && member.status === 'active' && member.role !== 'owner' ? (
                  <Button
                    label="Make owner"
                    variant="ghost"
                    accessibilityLabel={`Transfer ownership to ${member.display_name}`}
                    onPress={() =>
                      lifecycle(
                        member,
                        `Make ${member.display_name} the owner?`,
                        'They become the one owner of this workspace. You stay on as an admin. Only the owner can do this.',
                        'Transfer ownership',
                        () => transferOwnership(member.id),
                        `${member.display_name} is now the owner. You are an admin.`
                      )
                    }
                  />
                ) : null}
                {isActive && member.role !== 'owner' && member.status === 'active' ? (
                  <Button
                    label="Leave workspace"
                    variant="ghost"
                    accessibilityLabel="Leave this workspace"
                    onPress={() =>
                      lifecycle(
                        member,
                        `Leave ${household?.name ?? 'this workspace'}?`,
                        `You will no longer appear as a member or a view here. ${MEMBER_RETENTION_COPY}`,
                        'Leave workspace',
                        () => leaveWorkspace(member.id),
                        'You have left this workspace.'
                      )
                    }
                  />
                ) : null}
                {canManageMembersActive && member.role !== 'owner' &&
                (member.status === 'active' || member.status === 'inactive') ? (
                  <Button
                    label="Remove"
                    variant="ghost"
                    accessibilityLabel={`Remove ${member.display_name}`}
                    onPress={() => handleRemoveMember(member)}
                  />
                ) : null}
              </View>
            </View>
          );
        })}
        {canManageMembersActive ? (
          <Button
            label="Add member"
            icon="person-add-outline"
            variant="secondary"
            accessibilityLabel="Add a household member"
            onPress={() => setMemberForm({ member: null })}
          />
        ) : (
          <Text style={styles.actionDesc}>
            Only the owner or an admin can add or change members. Switch the active member
            above if that is you.
          </Text>
        )}
        <Text style={styles.actionDesc}>
          Add any person by name, with an optional label (for example Amma or Flatmate).
          A label never changes what someone can see or do. People marked “No login yet”
          are in the ledger without their own login — entries, budgets and goals can be
          added for them on this device; inviting them to their own phone is not available
          yet. Inactive members keep their history but do not appear for new entries
          or views, and can be brought back any time. Removing or leaving never deletes
          records: shared entries stay with their name, private entries stay hidden, and
          a copy already on their own device cannot be erased from here. The owner can
          transfer ownership (staying on as admin) before leaving. Roles (owner, admin,
          member, viewer) control what can be changed here; they
          are not account security, since anyone who can unlock the app can switch the
          active member.
        </Text>
      </Card>

      {can('view_audit_log') ? (
        <>
          <SectionHeader
            title="Activity log"
            subtitle={`Member, workspace and backup changes in ${household?.name ?? 'this workspace'}`}
          />
          <Card style={styles.card}>
            {auditLog.length === 0 ? (
              <Text style={styles.actionDesc}>
                Nothing yet. Adding or removing members, role and approver changes,
                archiving, and backup exports/imports will appear here.
              </Text>
            ) : (
              auditLog.slice(0, 50).map((entry) => (
                <ListRow
                  key={entry.id}
                  title={auditEntryText(entry, getMemberLabel, household?.name)}
                  subtitle={new Date(entry.updated_at).toLocaleString('en-IN')}
                />
              ))
            )}
            <Text style={styles.actionDesc}>
              Only the owner and admins can see this. It records who changed members,
              workspaces and backups — never entry names or amounts — and entries
              cannot be edited or removed.
            </Text>
          </Card>
        </>
      ) : null}

      <SectionHeader title="Appearance" subtitle="Applies on this device only" />
      <Card style={styles.card}>
        <SegmentedControl<ThemePreference>
          accessibilityLabel="Theme"
          value={preference}
          onChange={(next) => {
            void setPreference(next);
            showToast({ message: 'Theme updated.' });
          }}
          options={[
            { key: 'system', label: 'System' },
            { key: 'light', label: 'Light' },
            { key: 'dark', label: 'Dark' },
          ]}
        />
        <Text style={styles.actionDesc}>
          System follows your phone light/dark setting. Your choice is saved on this device.
        </Text>
      </Card>

      <SectionHeader title="Security" />
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <Text style={styles.actionTitle}>App lock ({biometricStatus.label})</Text>
            <Text style={styles.actionDesc}>
              {biometricStatus.available
                ? biometricStatus.enrolled
                  ? 'Ready to use on this device'
                  : 'Set up biometrics in your device Settings first'
                : 'Needs a phone with fingerprint or face unlock'}
            </Text>
          </View>
          <Switch
            accessibilityLabel="Biometric app lock"
            value={prefs.biometric_lock_enabled}
            onValueChange={(next) => void handleToggleBiometric(next)}
            trackColor={{ false: colors.borderStrong, true: colors.primaryDark }}
            thumbColor={prefs.biometric_lock_enabled ? colors.primary : colors.textMuted}
          />
        </View>
        <Text style={styles.groupLabel}>What “Private” means today</Text>
        <Text style={styles.actionDesc}>
          A private entry shows only in its creator&apos;s own view (tap their name at the top
          of Home or Ledger). It is hidden from the Combined view, from every other
          member&apos;s view, and from totals, balances, search and the Vault in those views.
          Everything is
          still stored on this one device — anyone who can unlock the app and switch to the
          owner&apos;s view can see it, and backups/exports include private entries. Family
          sync with per-member privacy is not set up yet.
        </Text>
      </Card>

      <SectionHeader title="Renewal reminders" subtitle="On this phone only — no server" />
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <Text style={styles.actionTitle}>Remind me before renewals are due</Text>
            <Text style={styles.actionDesc}>
              {reminderPermission === 'unsupported'
                ? 'Needs the Android or iOS app; due dates still show in the app.'
                : reminderPermission === 'denied'
                  ? 'Notification permission is off for Khazanix in your phone Settings.'
                  : '30, 7 and 1 day before each due date at 9am. Private renewals never show their name. Turn individual renewals off in their edit form.'}
            </Text>
          </View>
          <Switch
            accessibilityLabel="Renewal reminders"
            value={prefs.reminders_enabled && reminderPermission === 'granted'}
            onValueChange={(next) => void handleToggleReminders(next)}
            trackColor={{ false: colors.borderStrong, true: colors.primaryDark }}
            thumbColor={prefs.reminders_enabled ? colors.primary : colors.textMuted}
          />
        </View>
        <View style={styles.sep} />
        <ListRow
          title="What Khazanix never collects"
          subtitle="No account, no SMS access, no ads, no loan offers — our privacy promise."
          onPress={() =>
            void Linking.openURL(
              'https://github.com/mdmoeenajazkhan/khazanix/blob/main/docs/WHAT_WE_NEVER_COLLECT.md'
            )
          }
          trailing={<RowChevron />}
        />
      </Card>

      <SectionHeader title="Import & Capture" subtitle="Faster entry, still on this device" />
      <Card style={styles.card}>
        <ListRow
          title="Import entries (CSV)"
          subtitle="Bank statement or Money Manager / Ivy export, reviewed row by row. Duplicates start switched off."
          onPress={busy ? undefined : () => setImportOpen(true)}
          trailing={<RowChevron />}
        />
        <View style={styles.sep} />
        <ListRow
          title="Paste a bank or UPI message"
          subtitle="Tap the + button, then “Paste bank/UPI message”. Khazanix never reads your SMS inbox."
        />
      </Card>

      <SectionHeader title="Backup & Export" subtitle="Keep private copies somewhere safe" />
      <Card style={styles.card}>
        <Text style={styles.actionDesc}>{lastBackupStatus(prefs.last_backup_at).label}</Text>
        <Text style={styles.groupLabel}>Backup includes</Text>
        <SegmentedControl<'all' | 'workspace'>
          accessibilityLabel="Backup includes"
          value={backupScope}
          onChange={setBackupScope}
          options={[
            { key: 'all', label: 'All workspaces' },
            { key: 'workspace', label: 'This workspace' },
          ]}
        />
        <Text style={styles.actionDesc}>
          {backupScope === 'all'
            ? 'A full copy of every workspace on this device. Importing it restores all of them.'
            : `Only ${household?.name ?? 'this workspace'}. Importing it later puts its records into whichever workspace is open then.`}
        </Text>
        <ListRow
          title="Export encrypted backup"
          subtitle="Password-protected full copy. Only that password can open it — there is no recovery."
          onPress={busy || !can('export_backup') ? undefined : () => setExportPasswordOpen(true)}
          trailing={<RowChevron />}
        />
        <View style={styles.sep} />
        <ListRow
          title="Import backup"
          subtitle={`Encrypted or older plain backup; newer records win. A single-workspace backup imports into ${household?.name ?? 'the open workspace'}.`}
          onPress={busy || !can('import_backup') ? undefined : () => void handleImportJson()}
          trailing={<RowChevron />}
        />
        <View style={styles.sep} />
        <ListRow
          title="Export backup without encryption"
          subtitle="Plain file anyone can read. Only if you really need it."
          onPress={busy || !can('export_backup') ? undefined : handleExportJson}
          trailing={<RowChevron />}
        />
        <View style={styles.sep} />
        <ListRow
          title="Export transactions (CSV)"
          subtitle={`Spreadsheet-ready copy of ${household?.name ?? 'this workspace'} only.`}
          onPress={busy || !can('export_backup') ? undefined : () => void handleExportCsv()}
          trailing={<RowChevron />}
        />
        {!can('export_backup') ? (
          <Text style={styles.actionDesc}>{CAPABILITY_REASONS.export_backup}</Text>
        ) : null}
        {!can('import_backup') && can('export_backup') ? (
          <Text style={styles.actionDesc}>{CAPABILITY_REASONS.import_backup}</Text>
        ) : null}
      </Card>

      <SectionHeader title="Sample Data" />
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={[styles.actionDesc, styles.flex]}>
            {hasSampleData
              ? 'Demo entries and sample accounts are currently loaded.'
              : 'No demo entries currently active.'}
          </Text>
          <Badge
            label={hasSampleData ? 'Loaded' : 'Clean'}
            color={hasSampleData ? colors.warning : colors.income}
            backgroundColor={hasSampleData ? colors.warningSoft : colors.incomeSoft}
          />
        </View>
        {hasSampleData ? (
          <Button label="Clear Sample Data" variant="danger" disabled={!can('manage_sample_data')} onPress={handleClearSample} />
        ) : (
          <Button
            label="Load Sample Data"
            variant="secondary"
            disabled={!can('manage_sample_data')}
            onPress={() => {
              void loadSampleData().then(() =>
                showToast({ message: 'Sample data loaded — labelled Sample throughout.' })
              );
            }}
          />
        )}
        <Text style={styles.actionDesc}>
          Sample data is demo content for exploring. Clearing it also removes the sample
          accounts; your own records are never touched.
          {!can('manage_sample_data') ? ` ${CAPABILITY_REASONS.manage_sample_data}` : ''}
        </Text>
      </Card>

      <SectionHeader title="Advanced" subtitle="Family sync and storage details" />
      <Card style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.actionTitle}>Family sync</Text>
          <Badge
            label={supabaseStatus.isReady ? 'Ready' : 'Not set up yet'}
            color={supabaseStatus.isReady ? colors.income : colors.primary}
            backgroundColor={supabaseStatus.isReady ? colors.incomeSoft : colors.primarySoft}
          />
        </View>
        <Text style={styles.actionDesc}>
          {supabaseStatus.isReady
            ? 'Sync configuration found on this device.'
            : 'Family sync is not set up yet. Your records stay on this device.'}
        </Text>
        <Text style={styles.advancedLine}>App version: 0.2.0</Text>
        <Text style={styles.advancedLine}>Database schema: v10 (member lifecycle, workspaces, capabilities, audit log, sync-ready)</Text>
        <Text style={styles.advancedLine}>
          Storage: {Platform.OS === 'web' ? 'browser storage (web preview)' : 'on-device database'}
        </Text>
        <Text style={styles.advancedLine}>
          EXPO_PUBLIC_SUPABASE_URL: {supabaseStatus.urlConfigured ? 'configured' : 'unset'}
        </Text>
        <Text style={styles.advancedLine}>
          EXPO_PUBLIC_SUPABASE_ANON_KEY: {supabaseStatus.anonKeyConfigured ? 'configured' : 'unset'}
        </Text>
        <Text style={styles.actionDesc}>
          Configure values in `.env.local` (never commit secrets or service_role keys). Local
          records carry sync metadata (UUID, household_id, created_by, updated_at, is_deleted,
          visibility) for future delta sync.
        </Text>
      </Card>
      {exportPasswordOpen ? (
        <BottomSheet
          visible
          title="Encrypt this backup"
          onClose={() => setExportPasswordOpen(false)}
          footer={
            <Button
              label={busy ? 'Encrypting…' : 'Export encrypted backup'}
              disabled={busy}
              onPress={() => void handleExportEncrypted()}
            />
          }
        >
          <Text style={styles.actionDesc}>
            Only this password can open the backup. Khazanix cannot recover it for you — if you
            forget it, the backup stays locked. Vault document files are not inside backups,
            only their details.
          </Text>
          <TextField
            label="Backup password"
            value={exportPassword}
            onChangeText={setExportPassword}
            secureTextEntry
            autoCapitalize="none"
            hint={passwordHint(exportPassword)}
          />
          <TextField
            label="Type it again"
            value={exportPasswordConfirm}
            onChangeText={setExportPasswordConfirm}
            secureTextEntry
            autoCapitalize="none"
            error={
              exportPasswordConfirm && exportPassword !== exportPasswordConfirm
                ? 'Passwords do not match yet.'
                : null
            }
          />
        </BottomSheet>
      ) : null}
      {pendingImport ? (
        <BottomSheet
          visible
          title="Open encrypted backup"
          onClose={() => setPendingImport(null)}
          footer={
            <Button
              label={busy ? 'Opening…' : 'Open and import'}
              disabled={busy || !importPassword}
              onPress={() => void handleDecryptImport()}
            />
          }
        >
          <Text style={styles.actionDesc}>
            Type the password this backup was exported with. A wrong password changes nothing.
          </Text>
          <TextField
            label="Backup password"
            value={importPassword}
            onChangeText={setImportPassword}
            secureTextEntry
            autoCapitalize="none"
          />
        </BottomSheet>
      ) : null}
      {accountFormOpen ? (
        <AccountFormSheet visible onClose={() => setAccountFormOpen(false)} />
      ) : null}
      {importOpen ? <ImportSheet visible onClose={() => setImportOpen(false)} /> : null}
      {createWorkspaceOpen ? (
        <CreateWorkspaceSheet visible onClose={() => setCreateWorkspaceOpen(false)} />
      ) : null}
      {renameTarget ? (
        <RenameWorkspaceSheet
          visible
          workspace={renameTarget}
          onClose={() => setRenameTarget(null)}
        />
      ) : null}
      {memberForm ? (
        <MemberFormSheet
          visible
          member={memberForm.member}
          onClose={() => setMemberForm(null)}
        />
      ) : null}
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: { gap: spacing.sm },
    memberRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    memberBlock: { gap: 2 },
    memberActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    row: { flexDirection: 'row', gap: spacing.sm },
    rowBetween: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: 44,
    },
    flex: { flex: 1 },
    groupLabel: { ...typography.label, color: colors.textSecondary },
    chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    actionTitle: { ...typography.bodyStrong, color: colors.text },
    actionDesc: { ...typography.body, color: colors.textMuted },
    advancedLine: { ...typography.caption, color: colors.textSecondary },
    sep: { height: 1, backgroundColor: colors.border },
  });
