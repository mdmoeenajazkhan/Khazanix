---
name: expo-ui-screen
description: Conventions for building clean, accessible, iOS and Android cross-platform React Native + Expo screens in Khazanix using SafeAreaView, KeyboardAvoidingView, dark high-contrast cards, INR formatting, scope filtering, and fast + Quick Add UX.
---

# Expo UI Screen Skill

Use this skill when creating or updating screens and components under `src/screens/` or `src/components/`.

## Cross-Platform iOS & Android Rules
1. **Safe Areas:** Import `SafeAreaView` from `react-native-safe-area-context` (never from `react-native`). Use `edges={['top']}` on bottom-tab screens so the tab bar owns the bottom home-indicator/gesture inset cleanly across Dynamic Island, notches, and Android 3-button/gesture bars.
2. **Keyboard Handling:** Wrap every modal or form sheet containing `TextInput` in:
   ```tsx
   <KeyboardAvoidingView
     style={styles.backdrop}
     behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
   >
   ```
   Always pass `keyboardShouldPersistTaps="handled"` to `ScrollView` inside forms.
3. **Expo Go Compatibility:** Stick strictly to modules included in Expo Go SDK 58 (`@expo/vector-icons`, `expo-file-system`, `expo-sharing`, `expo-document-picker`, `expo-image-picker`, `expo-local-authentication`, `expo-crypto`, `expo-sqlite`). Never introduce native-only third-party packages that require custom dev clients in Phase 1.
4. **Alerts & Confirmations:** Use `showMessage` and `confirmAction` from `src/utils/alerts.ts` instead of raw `Alert.alert` so destructive confirmations work identically on iOS, Android, and Web.

## Visual & UX Conventions
- **Theme Tokens:** Always pull colors, spacing, radii, and font sizes from `src/constants/theme.ts` (dark `#0B1120` background, `#162032` high-contrast cards, crisp `#F8FAFC` text, `#34D399` income, `#FB7185` expense, `#A78BFA` renewals/reserves, `#38BDF8` primary).
- **Currency Formatting:** Default to INR (`₹`) with Indian digit grouping (`en-IN`) via `formatCurrency(amount, currencySymbol, currencyCode)` from `src/utils/finance.ts`.
- **Household Scope Filter:** Place `<ScopeToggle />` near the top of data screens (Dashboard, Ledger, Renewals) and filter active rows via `filterByScope(records, scope)`.
- **Fast `+ Quick Add` UX:** Keep transaction entry one tap away, pre-select `prefs.last_used_account_id`, default `visibility` to `'shared'`, and offer quick trip tag chips from existing transactions.
- **Accessibility:** Add `accessibilityLabel` to icon-only buttons and `accessibilityRole="tab"` / `accessibilityState={{ selected }}` to segmented toggles.
