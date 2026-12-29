import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Switch, Text, View } from 'react-native';

import { AccountFormSheet } from '../components/AccountFormSheet';
import { Button, IconButton } from '../components/Button';
import { Chip, SegmentedControl } from '../components/Chip';
import { TextField } from '../components/Fields';
import { Avatar, ListRow, RowChevron } from '../components/ListRow';
import { AppHeader, Screen } from '../components/Screen';
import { useToast } from '../components/Toast';
import { Badge, Card, SectionHeader } from '../components/UiPrimitives';
import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import {
  exportJsonBackup,
  exportTransactionsCsv,
  pickAndParseJsonBackup,
} from '../services/backupService';
import {
  getBiometricStatus,
  promptBiometricAuth,
  type BiometricStatus,
} from '../services/biometricService';
import { getSupabaseSyncReadiness } from '../services/supabaseConfig';
import { CURRENCY_OPTIONS, type MemberKey, type ThemePreference } from '../types/domain';
import { confirmAction, showMessage } from '../utils/alerts';

export function SettingsScreen({ onBack }: { onBack?: () => void }) {
  const {
    household,
    members,
    accounts,
    currencySymbol,
    snapshot,
    prefs,
    hasSampleData,
    currencyCode,
    updateHousehold,
    updateMemberName,
    updatePreferences,
    loadSampleData,
    clearSampleData,
    importBackup,
  } = useAppData();
  const { colors, preference, setPreference } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();

  const [householdNameDraft, setHouseholdNameDraft] = useState<string | null>(null);
  const [meNameDraft, setMeNameDraft] = useState<string | null>(null);
  const [spouseNameDraft, setSpouseNameDraft] = useState<string | null>(null);
  const [biometricStatus, setBiometricStatus] = useState<BiometricStatus>({
    available: false,
    enrolled: false,
    label: 'Checking...',
  });
  const [busy, setBusy] = useState(false);
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const supabaseStatus = getSupabaseSyncReadiness();

  const householdName = householdNameDraft ?? household?.name ?? 'Our Family Finance';
  const meName = meNameDraft ?? members.find((m) => m.member_key === 'me')?.display_name ?? 'Me';
  const spouseName =
    spouseNameDraft ?? members.find((m) => m.member_key === 'spouse')?.display_name ?? 'Spouse';

  useEffect(() => {
    let active = true;
    void getBiometricStatus().then((status) => {
      if (active) setBiometricStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveProfile = async () => {
    try {
      await updateHousehold({ name: householdName.trim() || 'Our Family Finance' });
      await updateMemberName('me', meName.trim() || 'Me');
      await updateMemberName('spouse', spouseName.trim() || 'Spouse');
      setHouseholdNameDraft(null);
      setMeNameDraft(null);
      setSpouseNameDraft(null);
      showToast({ message: 'Profile saved on this device.' });
    } catch (err) {
      showMessage('Save failed', err instanceof Error ? err.message : 'Unable to save profile.');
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

  const doExportJson = async () => {
    try {
      setBusy(true);
      const res = await exportJsonBackup(snapshot);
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
      'Anyone with the file can read your household finance records. Store it somewhere private.',
      'Export anyway',
      () => void doExportJson(),
      false
    );
  };

  const handleExportCsv = async () => {
    try {
      setBusy(true);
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

  const handleImportJson = async () => {
    try {
      setBusy(true);
      const payload = await pickAndParseJsonBackup();
      if (!payload) return;
      const result = await importBackup(payload);
      showToast({ message: `Backup imported. ${result.mergedCount} newer records merged.` });
    } catch (err) {
      showMessage('Import failed', err instanceof Error ? err.message : 'Invalid backup file.');
    } finally {
      setBusy(false);
    }
  };

  const handleClearSample = () => {
    confirmAction(
      'Clear sample data?',
      'Removes demo transactions, renewals, sample vault records and the sample accounts. Your own accounts, entries, household profile and categories stay.',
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

      <SectionHeader title="Household" />
      <Card style={styles.card}>
        <View style={styles.memberRow}>
          <Avatar name={meName || 'Me'} memberKey="me" />
          <Avatar name={spouseName || 'Spouse'} memberKey="spouse" />
          <Text style={styles.actionDesc}>{householdName}</Text>
        </View>
        <TextField label="Household name" value={householdName} onChangeText={setHouseholdNameDraft} />
        <View style={styles.row}>
          <View style={styles.flex}>
            <TextField label="Your name" value={meName} onChangeText={setMeNameDraft} />
          </View>
          <View style={styles.flex}>
            <TextField label="Partner's name" value={spouseName} onChangeText={setSpouseNameDraft} />
          </View>
        </View>
        <Text style={styles.groupLabel}>Default author for new entries</Text>
        <SegmentedControl<MemberKey>
          accessibilityLabel="Default author for new entries"
          value={prefs.active_member_key}
          onChange={(key) => {
            void updatePreferences({ active_member_key: key });
            showToast({ message: 'Default author updated.' });
          }}
          options={[
            { key: 'me', label: meName || 'Me' },
            { key: 'spouse', label: spouseName || 'Spouse' },
          ]}
        />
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
        <Button label="Save Profile" onPress={() => void handleSaveProfile()} />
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
          onPress={() => setAccountFormOpen(true)}
        />
      </Card>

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
          A private entry shows only in its owner&apos;s own view (tap their name at the top of
          Home or Ledger). It is hidden from the Combined view, from the other member&apos;s
          view, and from totals, balances, search and the Vault in those views. Everything is
          still stored on this one device — anyone who can unlock the app and switch to the
          owner&apos;s view can see it, and backups/exports include private entries. Family
          sync with per-member privacy is not set up yet.
        </Text>
      </Card>

      <SectionHeader title="Backup & Export" subtitle="Keep private copies somewhere safe" />
      <Card style={styles.card}>
        <ListRow
          title="Export backup"
          subtitle="Full copy of your household records. Not encrypted — store it privately."
          onPress={busy ? undefined : handleExportJson}
          trailing={<RowChevron />}
        />
        <View style={styles.sep} />
        <ListRow
          title="Import backup"
          subtitle="Merge a backup file; newer records win."
          onPress={busy ? undefined : () => void handleImportJson()}
          trailing={<RowChevron />}
        />
        <View style={styles.sep} />
        <ListRow
          title="Export transactions (CSV)"
          subtitle="Spreadsheet-ready copy of your ledger."
          onPress={busy ? undefined : () => void handleExportCsv()}
          trailing={<RowChevron />}
        />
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
          <Button label="Clear Sample Data" variant="danger" onPress={handleClearSample} />
        ) : (
          <Button
            label="Load Sample Data"
            variant="secondary"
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
        <Text style={styles.advancedLine}>App version: 0.1.0</Text>
        <Text style={styles.advancedLine}>Database schema: v1 (sync-ready)</Text>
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
      {accountFormOpen ? (
        <AccountFormSheet visible onClose={() => setAccountFormOpen(false)} />
      ) : null}
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: { gap: spacing.sm },
    memberRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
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
