import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Badge, Card, SectionHeader } from '../components/UiPrimitives';
import { theme } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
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
import { CURRENCY_OPTIONS, type MemberKey } from '../types/domain';
import { confirmAction, showMessage } from '../utils/alerts';

export function SettingsScreen() {
  const {
    household,
    members,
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

  const [householdNameDraft, setHouseholdNameDraft] = useState<string | null>(null);
  const [meNameDraft, setMeNameDraft] = useState<string | null>(null);
  const [spouseNameDraft, setSpouseNameDraft] = useState<string | null>(null);
  const [biometricStatus, setBiometricStatus] = useState<BiometricStatus>({
    available: false,
    enrolled: false,
    label: 'Checking...',
  });
  const [busy, setBusy] = useState(false);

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
      showMessage('Profile updated', 'Household and member display names saved locally.');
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
        `${biometricStatus.label} is not enrolled on this device yet. You can still use Khazanix locally and enable this later in a device with biometrics.`
      );
      return;
    }

    const auth = await promptBiometricAuth(`Enable ${biometricStatus.label} Lock`);
    if (auth.success) {
      await updatePreferences({ biometric_lock_enabled: true });
      showMessage('App lock enabled', `Khazanix will ask for ${biometricStatus.label} on launch.`);
    } else {
      showMessage('Not enabled', auth.error ?? 'Authentication was cancelled.');
    }
  };

  const handleExportJson = async () => {
    try {
      setBusy(true);
      const res = await exportJsonBackup(snapshot);
      showMessage(
        'Backup exported',
        res.shared
          ? `Prepared ${res.fileName} for saving or sharing.`
          : `Saved ${res.fileName} to cache.`
      );
    } catch (err) {
      showMessage('Export failed', err instanceof Error ? err.message : 'Could not export JSON.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      setBusy(true);
      const res = await exportTransactionsCsv(snapshot);
      showMessage(
        'CSV exported',
        res.shared
          ? `Prepared ${res.fileName} for Excel / Google Sheets.`
          : `Saved ${res.fileName} to cache.`
      );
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
      showMessage(
        'Backup merged',
        `Merged ${result.mergedCount} newer/missing records using Last-Write-Wins (LWW) rules.`
      );
    } catch (err) {
      showMessage('Import failed', err instanceof Error ? err.message : 'Invalid backup file.');
    } finally {
      setBusy(false);
    }
  };

  const handleClearSample = () => {
    confirmAction(
      'Clear sample data?',
      'Removes demo transactions, renewals, and sample vault records while keeping your household profile, accounts, and categories.',
      'Clear Sample Data',
      () => {
        void clearSampleData().then(() => {
          showMessage('Sample data cleared', 'Your ledger is ready for real household entries.');
        });
      }
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
        <Text style={styles.heading}>Settings & Sync Prep</Text>
        <Text style={styles.subheading}>
          Local-first storage · {Platform.OS === 'web' ? 'Web Preview Store' : 'expo-sqlite (WAL)'}
        </Text>

        {/* Household & Members */}
        <SectionHeader title="Household Profile" />
        <Card style={styles.card}>
          <Text style={styles.label}>Household Name</Text>
          <TextInput
            style={styles.input}
            value={householdName}
            onChangeText={setHouseholdNameDraft}
            placeholderTextColor={theme.colors.textMuted}
          />
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={styles.label}>Your Name (`me`)</Text>
              <TextInput
                style={styles.input}
                value={meName}
                onChangeText={setMeNameDraft}
                placeholderTextColor={theme.colors.textMuted}
              />
            </View>
            <View style={styles.flex}>
              <Text style={styles.label}>Spouse Name (`spouse`)</Text>
              <TextInput
                style={styles.input}
                value={spouseName}
                onChangeText={setSpouseNameDraft}
                placeholderTextColor={theme.colors.textMuted}
              />
            </View>
          </View>

          <Text style={styles.label}>Default Author for New Entries</Text>
          <View style={styles.chipsWrap}>
            {(['me', 'spouse'] as MemberKey[]).map((key) => (
              <Pressable
                key={key}
                onPress={() => void updatePreferences({ active_member_key: key })}
                style={[styles.chip, prefs.active_member_key === key && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    prefs.active_member_key === key && styles.chipTextActive,
                  ]}
                >
                  {key === 'me' ? meName || 'Me' : spouseName || 'Spouse'}
                </Text>
              </Pressable>
            ))}
          </View>

          <Pressable style={styles.primaryBtn} onPress={handleSaveProfile}>
            <Text style={styles.primaryBtnText}>Save Profile</Text>
          </Pressable>
        </Card>

        {/* Currency */}
        <SectionHeader title="Display Currency" />
        <Card style={styles.card}>
          <View style={styles.chipsWrap}>
            {CURRENCY_OPTIONS.map((opt) => {
              const active = opt.code === currencyCode;
              return (
                <Pressable
                  key={opt.code}
                  onPress={() =>
                    void updateHousehold({
                      currency_code: opt.code,
                      currency_symbol: opt.symbol,
                    })
                  }
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.symbol} {opt.code}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>

        {/* Backup & Export */}
        <SectionHeader
          title="Backup & Export"
          subtitle="Keep regular encrypted/private copies outside git"
        />
        <Card style={styles.card}>
          <Pressable disabled={busy} style={styles.actionRow} onPress={handleExportJson}>
            <Ionicons name="download-outline" size={20} color={theme.colors.primary} />
            <View style={styles.flex}>
              <Text style={styles.actionTitle}>Export Backup (JSON)</Text>
              <Text style={styles.actionDesc}>Full sync-ready snapshot with UUIDs & soft deletes</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
          </Pressable>

          <View style={styles.sep} />

          <Pressable disabled={busy} style={styles.actionRow} onPress={handleImportJson}>
            <Ionicons name="cloud-upload-outline" size={20} color={theme.colors.income} />
            <View style={styles.flex}>
              <Text style={styles.actionTitle}>Import Backup (JSON)</Text>
              <Text style={styles.actionDesc}>Last-Write-Wins merge by UUID & updated_at</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
          </Pressable>

          <View style={styles.sep} />

          <Pressable disabled={busy} style={styles.actionRow} onPress={handleExportCsv}>
            <Ionicons name="document-text-outline" size={20} color={theme.colors.warning} />
            <View style={styles.flex}>
              <Text style={styles.actionTitle}>Export Transactions (CSV)</Text>
              <Text style={styles.actionDesc}>Spreadsheet-ready active ledger export</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
          </Pressable>
        </Card>

        {/* Sample Data */}
        <SectionHeader title="Sample Data" />
        <Card style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.actionDesc}>
              {hasSampleData
                ? 'Demo household entries are currently loaded.'
                : 'No demo entries currently active.'}
            </Text>
            <Badge
              label={hasSampleData ? 'Seeded' : 'Clean'}
              color={hasSampleData ? theme.colors.warning : theme.colors.income}
              backgroundColor={hasSampleData ? theme.colors.warningSoft : theme.colors.incomeSoft}
            />
          </View>
          <View style={styles.row}>
            <Pressable style={[styles.secondaryBtn, styles.flex]} onPress={() => void loadSampleData()}>
              <Text style={styles.secondaryBtnText}>Load Sample Data</Text>
            </Pressable>
            <Pressable style={[styles.dangerBtn, styles.flex]} onPress={handleClearSample}>
              <Text style={styles.dangerBtnText}>Clear Sample Data</Text>
            </Pressable>
          </View>
        </Card>

        {/* Security */}
        <SectionHeader title="Security" />
        <Card style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.flex}>
              <Text style={styles.actionTitle}>Biometric App Lock ({biometricStatus.label})</Text>
              <Text style={styles.actionDesc}>
                {biometricStatus.available
                  ? biometricStatus.enrolled
                    ? 'Ready via expo-local-authentication'
                    : 'Hardware detected — enroll biometrics in device Settings'
                  : 'Placeholder toggle (requires iOS/Android biometrics)'}
              </Text>
            </View>
            <Switch
              value={prefs.biometric_lock_enabled}
              onValueChange={handleToggleBiometric}
              trackColor={{ false: theme.colors.borderStrong, true: theme.colors.primaryDark }}
              thumbColor={prefs.biometric_lock_enabled ? theme.colors.primary : theme.colors.textMuted}
            />
          </View>
        </Card>

        {/* Cloud Sync Readiness */}
        <SectionHeader title="Cloud Sync (Supabase — Ready)" />
        <Card style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.actionTitle}>Phase 2/3 Family Sync</Text>
            <Badge
              label={supabaseStatus.isReady ? 'Env Ready' : 'Offline Only'}
              color={supabaseStatus.isReady ? theme.colors.income : theme.colors.primary}
              backgroundColor={
                supabaseStatus.isReady ? theme.colors.incomeSoft : theme.colors.primarySoft
              }
            />
          </View>
          <Text style={styles.actionDesc}>
            All local records carry UUIDs, household_id, created_by, updated_at, is_deleted, and
            visibility flags for seamless delta sync once you connect Supabase.
          </Text>
          <View style={styles.envBox}>
            <Text style={styles.envLine}>
              EXPO_PUBLIC_SUPABASE_URL:{' '}
              <Text style={supabaseStatus.urlConfigured ? styles.envSet : styles.envMissing}>
                {supabaseStatus.urlConfigured ? 'configured' : 'unset'}
              </Text>
            </Text>
            <Text style={styles.envLine}>
              EXPO_PUBLIC_SUPABASE_ANON_KEY:{' '}
              <Text style={supabaseStatus.anonKeyConfigured ? styles.envSet : styles.envMissing}>
                {supabaseStatus.anonKeyConfigured ? 'configured' : 'unset'}
              </Text>
            </Text>
          </View>
          <Text style={styles.envHint}>
            Configure values in `.env.local` (never commit secrets or service_role keys).
          </Text>
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  container: {
    padding: theme.spacing.lg,
    paddingBottom: 48,
    gap: theme.spacing.md,
  },
  heading: {
    color: theme.colors.text,
    fontSize: theme.fontSize.xl,
    fontWeight: '800',
  },
  subheading: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
    marginBottom: 4,
  },
  card: {
    gap: theme.spacing.sm,
  },
  label: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
  },
  input: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    color: theme.colors.text,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: Platform.OS === 'ios' ? 11 : 8,
    fontSize: theme.fontSize.sm,
  },
  row: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  flex: {
    flex: 1,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 7,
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
  primaryBtn: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.md,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryBtnText: {
    color: theme.colors.background,
    fontSize: theme.fontSize.sm,
    fontWeight: '700',
  },
  secondaryBtn: {
    backgroundColor: theme.colors.cardElevated,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    borderRadius: theme.radius.md,
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: theme.colors.text,
    fontSize: theme.fontSize.xs,
    fontWeight: '700',
  },
  dangerBtn: {
    backgroundColor: theme.colors.expenseSoft,
    borderWidth: 1,
    borderColor: 'rgba(251, 113, 133, 0.4)',
    borderRadius: theme.radius.md,
    paddingVertical: 10,
    alignItems: 'center',
  },
  dangerBtnText: {
    color: theme.colors.expense,
    fontSize: theme.fontSize.xs,
    fontWeight: '700',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingVertical: 4,
  },
  actionTitle: {
    color: theme.colors.text,
    fontSize: theme.fontSize.sm,
    fontWeight: '700',
  },
  actionDesc: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
    marginTop: 2,
    lineHeight: 16,
  },
  sep: {
    height: 1,
    backgroundColor: theme.colors.border,
  },
  envBox: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    gap: 4,
  },
  envLine: {
    color: theme.colors.textSecondary,
    fontSize: theme.fontSize.xs,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  envSet: {
    color: theme.colors.income,
    fontWeight: '700',
  },
  envMissing: {
    color: theme.colors.warning,
    fontWeight: '700',
  },
  envHint: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
    fontStyle: 'italic',
  },
});
