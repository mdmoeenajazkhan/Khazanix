import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AccountFormSheet } from '../components/AccountFormSheet';
import { Button } from '../components/Button';
import { TextField } from '../components/Fields';
import { Avatar, ListRow } from '../components/ListRow';
import { Screen } from '../components/Screen';
import { useToast } from '../components/Toast';
import { Badge, Card } from '../components/UiPrimitives';
import { radius, spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { getBiometricStatus, type BiometricStatus } from '../services/biometricService';
import { formatCurrency } from '../utils/finance';

/**
 * First-run onboarding (UI-4/D4, DESIGN §5.2): your name + optional other
 * person (names only, #34 — no relationship assumed) → real
 * accounts OR explicit sample-data opt-in → lock offer + backup reminder.
 * Every step is skippable; nothing is pre-loaded silently.
 */
export function OnboardingScreen() {
  const {
    household,
    members,
    accounts,
    hasSampleData,
    currencySymbol,
    currencyCode,
    updateHousehold,
    updateMemberName,
    addMember,
    updatePreferences,
    loadSampleData,
    clearSampleData,
  } = useAppData();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();

  const [step, setStep] = useState(1);
  const owner = members.find((m) => m.role === 'owner') ?? members[0];
  const [householdName, setHouseholdName] = useState(household?.name ?? '');
  const [ownerName, setOwnerName] = useState(owner?.display_name ?? '');
  // Optional other person (#34): blank means a one-person household for
  // now; more people can be added anytime in Settings → Members.
  const [secondName, setSecondName] = useState('');
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const [biometric, setBiometric] = useState<BiometricStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void getBiometricStatus().then((status) => {
      if (active) setBiometric(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const saveNames = async () => {
    setBusy(true);
    try {
      if (householdName.trim()) await updateHousehold({ name: householdName.trim() });
      if (owner && ownerName.trim()) await updateMemberName(owner.id, ownerName.trim());
      if (secondName.trim() && members.length < 2) {
        await addMember(secondName.trim(), 'member');
      }
      setStep(2);
    } finally {
      setBusy(false);
    }
  };

  const exploreSample = async () => {
    setBusy(true);
    try {
      await loadSampleData();
      showToast({ message: 'Sample data loaded — clear it anytime in Settings.' });
      setStep(3);
    } finally {
      setBusy(false);
    }
  };

  const finish = async (enableLock: boolean) => {
    setBusy(true);
    try {
      await updatePreferences({
        has_completed_onboarding: true,
        ...(enableLock ? { biometric_lock_enabled: true } : {}),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View style={styles.hero}>
        <Ionicons name="wallet-outline" size={40} color={colors.primary} />
        <Text style={styles.title} accessibilityRole="header">
          Welcome to Khazanix
        </Text>
        <Text style={styles.subtitle}>
          Your household money, stored on this device. Step {step} of 3 — every step can be
          skipped and changed later in Settings.
        </Text>
      </View>

      {step === 1 ? (
        <Card style={styles.card}>
          <Text style={styles.cardTitle}>Your household</Text>
          <TextField
            label="Household name"
            value={householdName}
            onChangeText={setHouseholdName}
            placeholder="e.g. Our home"
          />
          <View style={styles.memberRow}>
            <Avatar name={ownerName || 'Me'} color={owner?.color} size={40} />
            <View style={styles.flex}>
              <TextField label="Your name" value={ownerName} onChangeText={setOwnerName} />
            </View>
          </View>
          <View style={styles.memberRow}>
            <Avatar name={secondName || '?'} color="#0F766E" size={40} />
            <View style={styles.flex}>
              <TextField
                label="Add another person (optional)"
                value={secondName}
                onChangeText={setSecondName}
                placeholder="Their name — or leave blank"
              />
            </View>
          </View>
          <Text style={styles.body}>
            One person is enough to start. Anyone you add is in the ledger on this device,
            with no login of their own yet. Add more people, labels and roles anytime in
            Settings → Members.
          </Text>
          <Button label="Continue" onPress={() => void saveNames()} loading={busy} />
          <Button label="Skip" variant="ghost" onPress={() => setStep(2)} />
        </Card>
      ) : null}

      {step === 2 ? (
        <Card style={styles.card}>
          <Text style={styles.cardTitle}>Add your accounts</Text>
          <Text style={styles.body}>
            Add your bank, card, UPI or cash with today&apos;s balance — or explore first with sample
            data. Sample data is clearly labelled and can be removed in one tap, accounts
            included.
          </Text>
          {accounts.map((acc) => (
            <ListRow
              key={acc.id}
              title={acc.name}
              subtitle={formatCurrency(acc.opening_balance, currencySymbol, currencyCode)}
              trailing={
                acc.is_sample === 1 ? (
                  <Badge label="Sample" color={colors.warning} backgroundColor={colors.warningSoft} />
                ) : undefined
              }
            />
          ))}
          {hasSampleData ? (
            <View style={styles.sampleBanner}>
              <Ionicons name="sparkles-outline" size={16} color={colors.warning} />
              <Text style={styles.sampleText}>You are exploring with sample data.</Text>
            </View>
          ) : null}
          <Button
            label="Add an account"
            icon="add"
            variant="secondary"
            onPress={() => setAccountFormOpen(true)}
          />
          {!hasSampleData ? (
            <Button
              label="Explore with sample data"
              icon="sparkles-outline"
              variant="secondary"
              onPress={() => void exploreSample()}
              loading={busy}
            />
          ) : (
            <Button
              label="Remove sample data"
              variant="ghost"
              onPress={() => void clearSampleData()}
            />
          )}
          <Button label="Continue" onPress={() => setStep(3)} />
          <Button label="Skip for now" variant="ghost" onPress={() => setStep(3)} />
        </Card>
      ) : null}

      {step === 3 ? (
        <Card style={styles.card}>
          <Text style={styles.cardTitle}>Keep it safe</Text>
          {biometric?.available && biometric.enrolled ? (
            <>
              <Text style={styles.body}>
                Lock Khazanix with {biometric.label} so balances stay private on this phone.
              </Text>
              <Button
                label={`Turn on ${biometric.label} lock`}
                icon="lock-closed-outline"
                onPress={() => void finish(true)}
                loading={busy}
              />
            </>
          ) : (
            <Text style={styles.body}>
              App lock is not available on this device right now. You can turn it on later in
              Settings → Security.
            </Text>
          )}
          <Text style={styles.body}>
            Your data lives only on this device. Export a backup from Settings → Backup & Export
            now and then, so a lost phone does not mean lost records.
          </Text>
          <Button label="Start using Khazanix" onPress={() => void finish(false)} loading={busy} />
        </Card>
      ) : null}

      {accountFormOpen ? (
        <AccountFormSheet visible onClose={() => setAccountFormOpen(false)} />
      ) : null}
    </Screen>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    hero: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.lg },
    title: { ...typography.title, color: colors.text, textAlign: 'center' },
    subtitle: { ...typography.body, color: colors.textMuted, textAlign: 'center' },
    card: { gap: spacing.md },
    cardTitle: { ...typography.heading, color: colors.text },
    body: { ...typography.body, color: colors.textSecondary },
    memberRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    sampleBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: colors.warningSoft,
    },
    sampleText: { ...typography.body, color: colors.text, flex: 1 },
  });
