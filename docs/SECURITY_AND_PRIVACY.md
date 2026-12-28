# Security & Privacy — Khazanix

## 1. Threat Model (Household Local-First App)
| Threat | Mitigation |
|---|---|
| Casual physical access to unlocked phone | Optional biometric lock (`expo-local-authentication`) using Face ID / Touch ID on iOS and Fingerprint / Face Unlock on Android. |
| Accidental commit of secrets or real financial data | Strict `.gitignore` blocks `.env`, `.env.local`, `*.db`, `*.sqlite*`, `khazanix-backup-*.json`, `khazanix-transactions-*.csv`, `backups/`, `exports/`, and native signing keys. |
| Exposure of spouse's `private` entries during cloud sync | Every row includes `visibility` (`'shared' \| 'private'`). Draft Supabase RLS policies in `supabase/migrations/001_init.sql` enforce private row isolation on the server. |
| Hardcoded database or service-role credentials | Client code reads only `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`. `service_role` keys are strictly forbidden in the mobile bundle. |
| Malformed/tampered backup import | `validateBackupPayload()` strictly checks schema version, required tables, and all 6 sync metadata fields before any SQLite transaction starts. |
| SQL injection | All SQLite queries use parameterized `?` bindings (never string concatenation of user input). |

## 2. Biometric Lock (`expo-local-authentication`)
- Implemented in [`src/services/biometricService.ts`](../src/services/biometricService.ts).
- **iOS:** Configured with `NSFaceIDUsageDescription` in `app.json` and uses Face ID / Touch ID labels dynamically; falls back to device passcode if configured (`disableDeviceFallback: false`).
- **Android:** Declares `USE_BIOMETRIC` and `USE_FINGERPRINT` permissions in `app.json`; checks hardware availability and enrollment before enabling the toggle.
- **Web:** Gracefully reports biometrics unavailable and keeps the toggle disabled without crashing.

## 3. Environment Variable Hygiene
- `.env.example` contains empty placeholders only.
- Copy `.env.example` → `.env.local` locally when configuring Phase 2 Supabase sync.
- Never paste credentials, tokens, policy PDFs, or real bank CSVs into issues, commits, or PR descriptions.

## 4. Backups & Receipt Files
- **Phase 1 storage:** SQLite database (`khazanix.db`) and copied vault attachments (`Paths.document/vault/`) live inside the OS app sandbox (excluded from casual access by other apps).
- **Exports:** JSON backups and CSV files are written transiently to `Paths.cache` and handed to the OS share sheet (`expo-sharing`). Store exported backups in an encrypted cloud folder or password-protected vault (e.g., encrypted ZIP/7z or Bitwarden/iCloud Advanced Data Protection).
- **Phase 3 target:** Native password-based encryption (AES-256-GCM) for exported backup files before leaving the device.
