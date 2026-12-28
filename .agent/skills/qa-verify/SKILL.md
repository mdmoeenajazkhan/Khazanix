---
name: qa-verify
description: Verification checklist and commands to validate Khazanix TypeScript types, ESLint, unit tests, iOS/Android Expo Go compatibility, cross-platform UI guards, and secret-leak safety before committing.
---

# QA Verify Skill

Run this checklist before concluding any feature, refactor, or schema change in Khazanix.

## 1. Automated Checks
```bash
npm run typecheck    # Must pass with 0 TypeScript errors (strict mode)
npm run lint         # Must pass with 0 errors (eslint-config-expo)
npm run test         # Must pass all pure-logic tests (sinking funds, LWW sync, backup/CSV)
npm run doctor       # Check Expo SDK 58 dependency & config compatibility
npm run export:web   # Optional: confirm web/PWA static bundle builds cleanly
```

## 2. iOS & Android Cross-Platform Audit
- **Safe areas:** Tab screens use `SafeAreaView` from `react-native-safe-area-context` (`edges={['top']}`).
- **Keyboards:** Modal forms wrap inputs in `KeyboardAvoidingView` (`Platform.OS === 'ios' ? 'padding' : 'height'`) with `keyboardShouldPersistTaps="handled"`.
- **File & Share APIs:** Backup/CSV/vault code uses SDK 58 `expo-file-system` (`File`, `Directory`, `Paths`) and checks `Sharing.isAvailableAsync()`, with clean `Platform.OS === 'web'` handling.
- **Biometrics:** `expo-local-authentication` checks `hasHardwareAsync()` and `isEnrolledAsync()`, and `app.json` retains `NSFaceIDUsageDescription`.
- **Date handling:** All `YYYY-MM-DD` comparisons parse local midnight via `parseIsoDateLocal()` to prevent UTC/IST off-by-one bugs.
- **Expo Go check:** Confirm `package.json` contains no custom native modules outside Expo Go SDK 58.

## 3. Security & Diff Review
Before staging/committing:
```bash
git status
git diff --cached --stat
rg -n "SUPABASE_SERVICE_ROLE|sk-|AIza|ghp_|BEGIN PRIVATE KEY" . --glob '!node_modules' --glob '!.git'
```
- Verify `.env`, `.env.local`, `*.db`, `*.sqlite*`, `*.apk`, `*.aab`, `*.ipa`, and backup JSON/CSV exports are ignored by `.gitignore` and **never** staged.
