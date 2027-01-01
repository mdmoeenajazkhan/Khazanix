# Security & Privacy — Khazanix

## 1. Threat Model (Household Local-First App)
| Threat | Mitigation |
|---|---|
| Casual physical access to unlocked phone | Optional biometric lock (`expo-local-authentication`) using Face ID / Touch ID on iOS and Fingerprint / Face Unlock on Android. |
| Accidental commit of secrets or real financial data | Strict `.gitignore` blocks `.env`, `.env.local`, `*.db`, `*.sqlite*`, `khazanix-backup-*.json`, `khazanix-transactions-*.csv`, `backups/`, `exports/`, and native signing keys. |
| Exposure of a member's `private` entries during cloud sync | Every row includes `visibility` (`'shared' \| 'private'`). Draft Supabase RLS policies in `supabase/migrations/001_init.sql` enforce private row isolation on the server. |
| Hardcoded database or service-role credentials | Client code reads only `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`. `service_role` keys are strictly forbidden in the mobile bundle. |
| Malformed/tampered backup import | Encrypted archives must pass AES-GCM authentication (header + ciphertext) before decryption; then `validateBackupPayload()` strictly checks schema version, required tables, and all 6 sync metadata fields before any merge. Wrong password/tamper imports nothing. |
| SQL injection | All SQLite queries use parameterized `?` bindings (never string concatenation of user input). |
| A viewer (or member) changing data they should not | Capability matrix (#36, `src/utils/capabilities.ts`) enforced in both repositories on every write path incl. import/recurring confirm: viewer read-only incl. export, backup import + sample data owner/admin only, private records creator-only even for owner/admin. Local roles gate this device only — anyone who can unlock the app can switch the active member, so this is an accidental-edit/workflow guard, not account security, until invites + RLS (#23/#37). |
| Removed/left member keeping access | Lifecycle (#40): inactive/left/removed members lose scope, pickers and authoring immediately in both repositories; shared history stays attributed, private entries stay hidden from everyone else, approver pointers to them are cleared, and lifecycle events are audit-logged. Honest limit, stated in-app: records are never deleted by removal and a copy already on the person's own device cannot be erased remotely — local roles gate this device only until accounts + RLS (#23/#37), where RLS helpers already require `status = 'active'`. |
| Audit log leaking finances | `audit_log` (#36) records actor, event kind, target member/workspace and a short detail (role names, export scope) — never entry titles, amounts or notes. Owner/admin of that workspace only can read it; append-only (no UI/repository update or delete, backup import union-merges, draft RLS has no update/delete policies). |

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
- **Encrypted backup (#21):** Settings → Export encrypted backup writes a versioned envelope (`khazanix-encrypted-backup` v1): scrypt KDF (N=32768, r=8, p=1, dkLen=32, ~32 MiB — tuned for low-end Android; export/import is rare) + AES-256-GCM, random 16-byte salt and 12-byte nonce per archive from `expo-crypto`, header bound as GCM additional data. Primitives are the audited pure-JS @noble/ciphers + @noble/hashes because Hermes has no reliable WebCrypto `crypto.subtle` and `expo-crypto` has no AES; no hand-rolled crypto. Wrong password or any tampering fails authentication and imports nothing. KDF parameters are in the header (bounded on import to prevent resource-exhaustion files) for future migration.
- **What it protects / does not:** Protects the backup file at rest wherever the user stores/shares it, assuming a strong password. It does not protect data on an unlocked phone, a weak/guessed password, or vault document files (not included in backups — metadata only). The password is never stored or logged and cannot be recovered.
- **Plain export** remains available with an explicit warning for compatibility; older plain backups import with a warning. CSV exports are plain. Files are written transiently to `Paths.cache` and handed to the OS share sheet; no automatic Drive/iCloud backup exists (no account), only a last-backup age reminder (>30 days).
