# Khazanix — Personal & Family Finance

[![CI](https://github.com/mdmoeenajazkhan/Khazanix/actions/workflows/ci.yml/badge.svg)](https://github.com/mdmoeenajazkhan/Khazanix/actions/workflows/ci.yml)
[![CodeQL](https://github.com/mdmoeenajazkhan/Khazanix/actions/workflows/codeql.yml/badge.svg)](https://github.com/mdmoeenajazkhan/Khazanix/actions/workflows/codeql.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
![Expo](https://img.shields.io/badge/Expo-SDK_58-000020) ![React Native](https://img.shields.io/badge/React_Native-0.89-61dafb) ![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178c6)

Local-first household finance for Indian families (INR/`en-IN`, Combined + per-member scopes), built with **React Native + Expo (TypeScript) + `expo-sqlite`** for **Android and iOS** (plus Expo Web/PWA): period-scoped Home, centre-+ amount-first Quick Add, private entries hidden outside the owner's view, renewals set-aside tracking, receipt/policy Vault, opt-in sample onboarding. Data stays on device (SQLite; web demo in browser `localStorage`).

**Live web demo:** https://khazanix.mmak-oss.workers.dev (public URL, `localStorage` only, not synced with phones)

- **Privacy first:** All data stays on your device inside SQLite (`khazanix.db`) — no account, no SMS access, no ads, no loan offers. See [What Khazanix never collects](docs/WHAT_WE_NEVER_COLLECT.md).
- **Family ready:** Add household members with roles (owner/admin/member/viewer) and switch instantly between **Combined Household** and each member's view. Members share this device until family sync/invites land.
- **Workspaces:** Keep Home, Parents, Flat and a small company as separate ledgers in one app (Settings → Workspaces) and switch at the top of Home — members, accounts, budgets, goals and vault never mix between them, the same person can have a different role in each, and archiving a workspace makes it read-only without deleting history. With one workspace the switcher stays invisible and nothing changes.
- **Sync ready:** Every row uses client-generated UUIDs, `household_id`, `created_by`, `updated_at`, `is_deleted`, and `visibility` (`shared` / `private`) for a clean Phase 2/3 migration to Supabase + RLS.

## Screenshots

Screenshots pending device smoke — capture list: Home light/dark, Quick Add, Ledger, Renewals, Vault, onboarding. No placeholder images are used.

---

## Quickstart

```bash
npm install
npx expo start
```

Available verification commands:
```bash
npm run typecheck     # TypeScript strict verification
npm run lint          # ESLint (eslint-config-expo)
npm run test          # Unit tests (sinking-fund math, LWW sync, CSV/backup)
npm run doctor        # Check Expo SDK & dependency health
npm run export:web    # Optional static Web / PWA export (alias: npm run build:web)
```

### Continuous integration & web deploy

- **CI (GitHub Actions):** typecheck, lint, unit tests, expo-doctor, and the web export build run on pushes to `main` and pull requests; CodeQL (JavaScript/TypeScript) runs on push/PR and weekly; Dependabot (`.github/dependabot.yml`) opens grouped weekly minor/patch updates for npm and GitHub Actions. Workflow files live in `.github/workflows/` and are active on `main` (first green runs: CI #2, CodeQL #1).
- **Web/PWA on Cloudflare Workers:** `wrangler.jsonc` serves the static Expo web export (`dist/`, single-page-application fallback) as Workers assets for the `khazanix` worker. Cloudflare Workers Builds settings: build command `npm run build:web`, deploy command `npx wrangler deploy`, root directory `/`, production branch `main`. The web build stores data in the browser's `localStorage` only — it is a preview/PWA store, not synced with the phone app, and anyone with the URL can open it, so treat a public URL accordingly.

---

## Expo Go Setup (Free on Android & iOS)

You can test **Khazanix** immediately on real Android phones and iPhones with **no Mac** and **no paid developer account**:

1. **Install Expo Go:**
   - **Android:** Install *Expo Go* from the Google Play Store.
   - **iOS (iPhone/iPad):** Install *Expo Go* from the Apple App Store.
2. **Start the dev server on your computer:**
   ```bash
   npx expo start
   ```
3. **Connect on the same Wi-Fi network:**
   - **Android:** Open Expo Go → tap **Scan QR code** → scan the terminal QR code.
   - **iOS:** Open the iPhone **Camera** app → scan the QR code → tap the banner to open in Expo Go.
4. **Different Wi-Fi / mobile hotspot / strict router?**
   Start Metro with tunneling:
   ```bash
   npx expo start --tunnel
   ```
   (Accept installing `@expo/ngrok` if prompted.)

> **Note:** Phase 1 uses only Expo Go–compatible modules (`expo-sqlite`, `expo-file-system`, `expo-sharing`, `expo-document-picker`, `expo-image-picker`, `expo-local-authentication`, `expo-crypto`, `react-native-safe-area-context`).

---

## Permanent Install Options

### Android (Free Sideload `.apk` for Family Phones)
`eas.json` includes a `preview` profile configured with `"buildType": "apk"`:
```bash
npm install -g eas-cli
eas login
eas build -p android --profile preview
```
EAS builds a downloadable `.apk` link you can share and install directly on family Android phones (enable "Install unknown apps" once).

### iOS Options
1. **Free Development:** Run via **Expo Go** (above) with zero cost and no Mac.
2. **Free 7-Day Xcode Sideload (requires a Mac):** Connect your iPhone to Xcode with a free Apple ID to install a signed build that expires every 7 days.
3. **Paid TestFlight (\$99/yr Apple Developer Program):** Run `eas build -p ios --profile preview` or `--profile production` and distribute to another member via TestFlight.
4. **Expo Web PWA (Free, no expiry):** Run `npm run export:web`, host the static `dist/` folder privately, open it in Safari on iPhone, and tap **Share → Add to Home Screen**. (The web build uses a `localStorage` preview store automatically.)

---

## Backup & Restore Flow

In **Settings → Backup & Export**:
- **Export encrypted backup (recommended):** Password-protected archive (`khazanix-backup-YYYY-MM-DD.encrypted.json`, AES-256-GCM + scrypt via audited @noble libraries). Only that password can open it — there is no recovery, so store the password in your password manager. Settings shows when you last exported and nudges after 30 days; there is no automatic cloud backup and no account.
- **Export backup without encryption:** Plain JSON snapshot (`khazanix-backup-YYYY-MM-DD.json`) anyone with the file can read. Kept for compatibility; store it privately.
- **Backup scope:** Export includes **all workspaces** by default, or only the current workspace (Settings → Backup & Export → Backup includes). An all-workspaces backup restores every workspace; a single-workspace or older backup imports into whichever workspace is open when you import it.
- **Import backup:** Picks an encrypted or older plain backup, asks for the password when needed (wrong password/tampered file imports nothing), validates strictly, and merges using **Last-Write-Wins (LWW)** — no duplicate records. The import report shows merged + held record counts.
- **Restore drill:** Export an encrypted backup, save it outside the phone, then import it on a second device or the web demo and check Home totals, Ledger count and Renewals match. Vault document *files* are not inside backups — only their details (title, provider, policy number, expiry) — so keep original policy/receipt files safe separately.
- **Export Transactions (CSV):** Exports the current workspace's active ledger entries (`khazanix-transactions-YYYY-MM-DD.csv`) for Excel or Google Sheets.

> Never commit exported JSON/CSV backups to git. `.gitignore` blocks `khazanix-backup-*.json`, `khazanix-transactions-*.csv`, `*.db`, `backups/`, and `exports/` automatically.

---

## Roadmap

- **Phase 1 — Local-First MVP (Current `v0.2.0`):**
  Home (period-scoped net/balances/category donut/cash-flow/due-next), Ledger (date-grouped rows, edit/delete with undo, filter sheet), centre-+ amount-first Quick Add with category grid and paste-a-bank/UPI-message fill (long-press: renewal/vault), CSV import with review queue and duplicate detection, private entries hidden outside the owner's view, expanded household categories, Renewals & Sinking Funds, Receipts & Policy Vault, Settings behind the household avatar, light/dark/system warm-ledger themes, Biometric Lock, JSON/CSV Backup & Restore, Indian household sample data. UI plan complete per `docs/DESIGN.md`: UI-1 (design system), UI-2 (navigation + Home), UI-3 (capture + Ledger) and UI-4 (Renewals/Vault/Settings/onboarding). First run is a skippable onboarding (household names → add real accounts or explicitly explore with labelled sample data → app-lock offer); sample data is never pre-loaded and clearing it also removes the sample accounts. Renewals are grouped Overdue / Due in 30 days / Later with set-aside progress; the Vault has search, grid/list, photo thumbnails/preview and Attach for metadata-only items; Settings is grouped Household / Appearance / Security / Backup & Export / Sample Data / Advanced.
- **Phase 2 — Family Cloud Sync (Supabase Free Tier):**
  Auth sign-in for household members, delta sync (`updated_at > last_synced_at`), offline mutation queue, private vs. shared Row-Level Security policies (`supabase/migrations/001_init.sql`), and encrypted Supabase Storage for vault PDFs/photos.
- **Members (M1 local model shipped in Unreleased) & invites (planned):**
  The household is no longer fixed at two people: Settings → Members adds/renames/re-roles/removes local members with owner/admin/member/viewer roles (exactly one owner; viewers are read-only on this device), scopes are Combined + each member by name, and private entries stay hidden outside their creator's view. Members still share this one device — inviting family to join from their own phone needs accounts + sync and is planned in [`docs/INVITES_PLAN.md`](docs/INVITES_PLAN.md): M1 N-member local model (done) → M2 Supabase auth/sync → M3 invites → M4 hardening. Relationship-free member profiles (#34, Epic #33, shipped in Unreleased): add any person by name with an optional display-only label (e.g. Amma, Flatmate, Accounts — never read by scope/permission/aggregate logic) and a “No login yet” placeholder status for people in the ledger without their own login/device; entries, budgets and goals can be attributed to them, onboarding asks names only with no assumed second member, and the sample person is clearly labelled Sample (schema/backup v7; v1–v6 backups import with an empty label). Flexible members/workspaces for joint family, groups and small company are analysed in [`docs/COMPETITIVE_MEMBERS.md`](docs/COMPETITIVE_MEMBERS.md) and tracked as Epic [#33](https://github.com/mdmoeenajazkhan/khazanix/issues/33): #34 member profiles, #35 multiple workspaces with switching and #36 roles/capabilities matrix + audit log and #40 member lifecycle shipped in Unreleased (household/group/company ledgers that never mix, role per workspace, archive read-only, backup all-vs-one workspace, ADR-003; capability matrix enforced in both repositories — viewer read-only incl. export, member edits own/shared, admin manages members/workspace, private entries creator-only even for owner/admin — append-only activity log in Settings for owner/admin with no entry amounts, approver “submits to” pointer with no approval workflow yet; lifecycle: mark inactive (history kept, out of pickers/views, bring back any time), leave, remove, bring back, and owner-only ownership transfer with the old owner staying as admin — removal never deletes records, shared entries stay named, private entries stay hidden, and a copy on their own device cannot be erased from here; schema/backup v10); the rest (#37 invites/claim, #38 company mode, #39 accountant share) planned, not shipped.
- **Competitive roadmap — Now/Next/Later (Epic [#16](https://github.com/mdmoeenajazkhan/khazanix/issues/16), planned):**
  Now: capture assist without SMS permission + statement/import migration (#17, shipped in Unreleased: paste a bank/UPI message in Quick Add, or Settings → Import & Capture for bank/Money Manager/Ivy CSV with review + dedupe), budgets with pace + monthly household review (#18, shipped in Unreleased: household vs personal budgets by scope, parent includes child spend, optional one-month rollover, Home budget strip + shareable monthly review), renewal reminders + reserve health (#19, shipped in Unreleased: local 30/7/1-day reminders, opt-in, private-safe text; vault expiry), search/tags/splits/recurring (#20, shipped in Unreleased: Ledger search across title/notes/category/account/#tags, free-form tags with totals, split entries across categories counted once in balances and by line in budgets/breakdown, recurring rent/SIP/salary templates that ask before adding; schema/backup v5), encrypted backup (#21, shipped in Unreleased: password-protected AES-256-GCM/scrypt archive, last-backup age + 30-day nudge, plain export kept with warning, wrong-password/tamper imports nothing), goals + manual net worth + FY summary (#22, shipped in Unreleased: household/personal goals with monthly-needed in the Home monthly picture, manual FD/PPF/MF/gold/property and loan values labelled with as-of/staleness, dated snapshots, Apr–Mar 80C/80D/home-loan/HRA summary from tags/categories — a summary of your records, not tax advice; schema/backup v6). Next: two-phone sync preserving private hiding (#23). Later, only on evidence: optional Account-Aggregator import via a partner, paid sync/backup hosting (local core + export always free), widgets, Hindi UI. Analysis and non-goals (no SMS permission, ads, or loan/MF distribution): [`docs/COMPETITIVE_ANALYSIS.md`](docs/COMPETITIVE_ANALYSIS.md).

---

## Documentation Index
- [AGENTS.md](AGENTS.md) — Engineering conventions & agent guardrails
- [docs/DESIGN.md](docs/DESIGN.md) — UI/UX review, target design system, screen specs & phased UI plan (UI-1 → UI-4)
- [docs/PRD.md](docs/PRD.md) — Product requirements & acceptance criteria
- [docs/COMPETITIVE_ANALYSIS.md](docs/COMPETITIVE_ANALYSIS.md) — 12-competitor Product Owner analysis, Now/Next/Later roadmap (Epic #16)
- [docs/WHAT_WE_NEVER_COLLECT.md](docs/WHAT_WE_NEVER_COLLECT.md) — Plain-language privacy promise (no account/SMS/ads/loan offers)
- [docs/INVITES_PLAN.md](docs/INVITES_PLAN.md) — Invite-members audit & phased plan (M1 local members done; M2 auth/sync + M3 invites planned)
- [docs/COMPETITIVE_MEMBERS.md](docs/COMPETITIVE_MEMBERS.md) — Members/workspaces competitive analysis: family, groups, small company (Epic #33, planned)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Local-first SQLite + sync design
- [docs/SCHEMA.md](docs/SCHEMA.md) — Logical schema across SQLite & Postgres
- [docs/SECURITY_AND_PRIVACY.md](docs/SECURITY_AND_PRIVACY.md) — Threat model, biometrics, `.env` hygiene
- [docs/DECISIONS/ADR-001-local-first-expo-sqlite.md](docs/DECISIONS/ADR-001-local-first-expo-sqlite.md) — Architecture decision record
- [docs/DECISIONS/ADR-002-member-identity-uuid.md](docs/DECISIONS/ADR-002-member-identity-uuid.md) — Member identity = UUID; `me`/`spouse` retired (M1)
- [docs/DECISIONS/ADR-003-workspaces-household-id.md](docs/DECISIONS/ADR-003-workspaces-household-id.md) — Workspaces reuse `households`/`household_id`; membership per workspace (#35)
- [CHANGELOG.md](CHANGELOG.md) — Release history
- [llms.txt](llms.txt) — Compact AI index
- [CONTRIBUTING.md](CONTRIBUTING.md) — Setup, checks & PR flow
- [SECURITY.md](SECURITY.md) — Reporting & local-first security notes