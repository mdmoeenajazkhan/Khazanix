import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
} from 'react-native';

import {
  MIN_TOUCH_TARGET,
  radius,
  spacing,
  typography,
  type ThemeColors,
} from '../constants/theme';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { dateInputError, formatAmountInput } from '../utils/input';

interface TextFieldProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  hint?: string;
  error?: string | null;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  multiline?: boolean;
  accessibilityLabel?: string;
  secureTextEntry?: boolean;
}

/** Labelled text input with inline hint/error (DESIGN.md §4.4). */
export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  hint,
  error,
  keyboardType,
  autoCapitalize = 'sentences',
  multiline = false,
  accessibilityLabel,
  secureTextEntry = false,
}: TextFieldProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={accessibilityLabel ?? label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        multiline={multiline}
        secureTextEntry={secureTextEntry}
        style={[styles.input, multiline && styles.inputMultiline, error ? styles.inputError : null]}
      />
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

/**
 * Amount input with live Indian digit grouping while typing (1,45,000).
 * Value is the grouped display string; parse with parseAmountInput.
 */
export function AmountField({
  label,
  value,
  onChangeText,
  currencySymbol = '₹',
  error,
  placeholder = '0',
  autoFocus = false,
  large = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  currencySymbol?: string;
  error?: string | null;
  placeholder?: string;
  autoFocus?: boolean;
  /** Hero size for amount-first capture (Quick Add). */
  large?: boolean;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.amountWrap, error ? styles.inputError : null]}>
        <Text style={[styles.currency, large && styles.currencyLarge]}>{currencySymbol}</Text>
        <TextInput
          accessibilityLabel={label}
          autoFocus={autoFocus}
          value={value}
          onChangeText={(raw) => onChangeText(formatAmountInput(raw))}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          keyboardType="decimal-pad"
          style={[styles.amountInput, large && styles.amountInputLarge]}
        />
      </View>
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Date input (YYYY-MM-DD) with real calendar validation inline.
 * A native picker needs @react-native-community/datetimepicker, which is not
 * currently a dependency; adding it is deferred (see DESIGN.md UI-1 notes) so
 * UI-1 ships no new native modules. Invalid dates like 2026-99-99 are rejected.
 */
export function DateField({
  label,
  value,
  onChangeText,
  showError = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  showError?: boolean;
}) {
  const error = showError ? dateInputError(value) : null;
  return (
    <TextField
      label={label}
      value={value}
      onChangeText={onChangeText}
      placeholder="YYYY-MM-DD"
      hint="Format: YYYY-MM-DD"
      error={error}
      keyboardType="numbers-and-punctuation"
      autoCapitalize="none"
    />
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    field: { gap: spacing.xs },
    label: { ...typography.label, color: colors.textSecondary },
    input: {
      minHeight: MIN_TOUCH_TARGET,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      color: colors.text,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      ...typography.body,
    },
    inputMultiline: { minHeight: 72, textAlignVertical: 'top' },
    inputError: { borderColor: colors.expense },
    amountWrap: {
      minHeight: MIN_TOUCH_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
    },
    currency: { ...typography.heading, color: colors.textMuted },
    amountInput: {
      flex: 1,
      color: colors.text,
      fontSize: 20,
      lineHeight: 26,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      paddingVertical: spacing.sm,
    },
    currencyLarge: { fontSize: 28, lineHeight: 34 },
  amountInputLarge: { fontSize: 34, lineHeight: 40, paddingVertical: spacing.md },
  hint: { ...typography.caption, color: colors.textMuted },
    error: { ...typography.caption, color: colors.expense },
  });
