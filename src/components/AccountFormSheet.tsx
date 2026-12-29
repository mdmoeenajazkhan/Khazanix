import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from './Button';
import { Chip } from './Chip';
import { AmountField, TextField } from './Fields';
import { BottomSheet } from './Screen';
import { useToast } from './Toast';
import { spacing, typography, type ThemeColors } from '../constants/theme';
import { useAppData } from '../context/AppDataContext';
import { useThemedStyles } from '../context/ThemeContext';
import type { AccountType } from '../types/domain';
import { parseAmountInput } from '../utils/input';

const TYPES: { key: AccountType; label: string }[] = [
  { key: 'bank', label: 'Bank' },
  { key: 'credit_card', label: 'Credit card' },
  { key: 'upi', label: 'UPI' },
  { key: 'cash', label: 'Cash' },
];

/** Add a real account with an opening balance (onboarding + Settings, UI-4). */
export function AccountFormSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { prefs, currencySymbol, createAccount } = useAppData();
  const styles = useThemedStyles(createStyles);
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('bank');
  const [institution, setInstitution] = useState('');
  const [opening, setOpening] = useState('');
  const [last4, setLast4] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  // Parents mount this sheet only while open, so state starts fresh.

  const parsedOpening = opening.trim() === '' ? 0 : parseAmountInput(opening);
  const openingValid = Number.isFinite(parsedOpening) && parsedOpening >= 0;

  const save = async () => {
    setTouched(true);
    if (!name.trim() || !openingValid) return;
    setSaving(true);
    try {
      await createAccount({
        name: name.trim(),
        type,
        institution: institution.trim() || null,
        // Card balances are stored negative when money is owed.
        opening_balance: type === 'credit_card' ? -parsedOpening : parsedOpening,
        last4: last4.trim() || null,
        created_by: prefs.active_member_key,
        visibility: 'shared',
      });
      showToast({ message: 'Account added.' });
      onClose();
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : 'Could not add account.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      title="Add account"
      onClose={onClose}
      footer={<Button label="Add account" onPress={() => void save()} loading={saving} />}
    >
      <TextField
        label="Account name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. HDFC Salary Bank"
        error={touched && !name.trim() ? 'Give this account a name.' : null}
      />
      <Text style={styles.label}>Type</Text>
      <View style={styles.chipRow}>
        {TYPES.map((t) => (
          <Chip
            key={t.key}
            label={t.label}
            selected={type === t.key}
            accessibilityLabel={`Account type ${t.label}`}
            onPress={() => setType(t.key)}
          />
        ))}
      </View>
      <AmountField
        label={type === 'credit_card' ? 'Amount owed today' : 'Balance today'}
        value={opening}
        onChangeText={setOpening}
        currencySymbol={currencySymbol}
        error={touched && !openingValid ? 'Enter a balance of zero or more.' : null}
      />
      <TextField
        label="Bank / provider (optional)"
        value={institution}
        onChangeText={setInstitution}
        placeholder="e.g. HDFC Bank"
      />
      <TextField
        label="Last 4 digits (optional)"
        value={last4}
        onChangeText={(v) => setLast4(v.replace(/\D/g, '').slice(0, 4))}
        keyboardType="number-pad"
        placeholder="4821"
      />
    </BottomSheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    label: { ...typography.label, color: colors.textSecondary },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  });
