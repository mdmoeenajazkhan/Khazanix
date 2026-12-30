# Khazanix — Agent & Engineering Guide

Local-first Personal & Family Finance mobile app built with **React Native + Expo (SDK 58, TypeScript) + `expo-sqlite`**, targeting **Android and iOS** from a single codebase (with optional Expo Web/PWA compatibility). Current version: **v0.2.0**.

## Setup & Common Commands
```bash
npm install               # Install dependencies
npx expo start            # Start Metro dev server (scan QR in Expo Go)
npx expo start --tunnel   # Use tunnel if phone & laptop are on different networks
npm run typecheck         # TypeScript strict check (tsc --noEmit)
npm run lint              # ESLint check (eslint .)
npm run test              # Unit tests via tsx --test tests/*.test.ts
npm run doctor            # Expo SDK / config compatibility check
npm run export:web        # Verify optional Expo Web / PWA static bundle
npm run build:web         # Same export; Cloudflare Workers Builds build command
```

## CI & Web Deploy
- `.github/dependabot.yml` — grouped weekly Dependabot (npm + github-actions, minor/patch grouped).
- `wrangler.jsonc` — Cloudflare Workers static-assets config for the `khazanix` web/PWA deploy (`dist/`, SPA fallback). Never add account ids or secrets to it; Workers Builds auth comes from the dashboard. Dashboard: build `npm run build:web`, deploy `npx wrangler deploy`, root `/`, production branch `main`.
- GitHub Actions workflows (`.github/workflows/ci.yml`, `codeql.yml`) are active on `main` with green runs (CI #2, CodeQL #1); live web demo: https://khazanix.mmak-oss.workers.dev.

## Folder Map
- `App.tsx` — Root shell: `SafeAreaProvider`, `AppDataProvider`, onboarding gate (UI-4/D4; existing installs marked onboarded in `initialize()`), biometric lock gate, centre-+ tab navigator (Home/Ledger/+/Renewals/Vault; Settings behind header avatar, UI-2/D3).
- `src/types/domain.ts` — Shared TypeScript domain interfaces & `SyncMetadata` contract.
- `src/constants/theme.ts` — Warm-ledger light/dark design tokens (gold/emerald, WCAG AA), spacing, radii, typography. Theme choice is a device preference via `src/context/ThemeContext.tsx`; screens use `useTheme()`/`useThemedStyles()`, never static colours.
- `src/utils/id.ts` — Client-side UUID generator (`expo-crypto`).
- `src/utils/finance.ts` — Pure currency (`₹` / `en-IN`), sinking-fund math, date advancement, period ranges (month/FY/custom), range-aware dashboard rollups, account balances, insight/cash-flow/due-next helpers, D2 private-visibility scope filter (`filterByScope` — every list/aggregate surface must use it), ledger grouping/filters, capture ordering/suggestions, edit/restore metadata rules.
- `src/utils/capture.ts` — Capture assist + CSV import (#17): paste bank/UPI message parser (OTP/failed refused, never SMS inbox), bank/Money Manager/Ivy CSV parsing, dedupe keys, category rules (device pref `category_rules`). Import UI: `src/components/ImportSheet.tsx` (Settings → Import & Capture, review queue, batch undo via soft-delete).
- `src/utils/sync.ts` — LWW conflict resolution, delta sync filters, RFC 4180 CSV & JSON backup validator.
- `src/db/schema.ts` — Versioned `expo-sqlite` DDL migrations (`PRAGMA user_version`).
- `src/db/seedData.ts` — Base catalog (household/members/nested categories incl. UI-3 roots; merges idempotently into existing installs; NO accounts) + opt-in sample data incl. sample accounts, all `is_sample = 1` (UI-4/D4). `src/utils/onboarding.ts` holds the fresh-vs-existing detection and the safe sample-account reflag/purge rules — never reflag/delete a user account.
- `src/db/repository.ts` — Shared persistence interface (`KhazanixRepository`).
- `src/db/sqliteRepository.ts` — Native iOS/Android `expo-sqlite` implementation (WAL, foreign keys, transactions, `kv-store` device prefs).
- `src/db/webRepository.ts` — Expo Web/PWA `localStorage` fallback (selected via `src/db/index.web.ts`).
- `src/utils/encryptedBackup.ts` — Encrypted backup (#21): AES-256-GCM + scrypt via @noble/ciphers/@noble/hashes (Hermes has no reliable WebCrypto; expo-crypto = random only), versioned envelope, header as GCM AAD, bounded KDF params, last-backup age. UI in Settings → Backup & Export; password never stored.
- Member profiles (#34): `household_members.member_label` is an optional free-text label (e.g. Amma, Flatmate, Accounts) that is **display only — no scope/permission/aggregate/RLS logic may read it** (grep/test proof in `tests/memberProfiles.test.ts`); `is_placeholder = 1` is a person in the ledger with no login/device yet (“No login yet”; entries/budgets/goals attributable, owner/admin may set up personal budgets/goals for them, viewer read-only unchanged, claim-on-invite is #37). Schema/backup v7 (v1–v6 imports get an empty label). Onboarding asks names only, assumes no second member; sample person is “Sample member”/label Sample. `src/components/MemberFormSheet.tsx` is the add/edit profile sheet (name + role required, label optional, placeholder toggle; edit owner/admin only).
- `src/utils/goals.ts` + `src/components/GoalSheets.tsx` — Goals/net worth/FY summary (#22): household (`member_id` null, Combined/shared) vs personal (member scope, private) like budgets; manual contributions only (linked entry never auto-counted); manual wealth values labelled with as-of/staleness, dated snapshots per scope, no live prices; FY Apr–Mar tax summary by tag/category mapping, not tax advice. Schema/backup v6 (`savings_goals`/`goal_contributions`/`wealth_items`/`net_worth_snapshots`).
- `src/utils/ledger.ts` + `src/components/RecurringSheet.tsx` — Search/tags/splits/recurring (#20): tags + split lines are JSON columns on `transactions` (parent category = first line; balances count total once, category/budget aggregation by line), `recurring_templates` table (schema/backup v5) generates due drafts for Confirm/Skip, never silent posting.
- `src/utils/budgets.ts` + `src/components/BudgetSheets.tsx` — Category budgets + monthly review (#18): household (`member_id` null, Combined/shared) vs personal (member scope incl. private) budgets never mix; parent includes child spend, totals outermost only; one-month rollover; pace + review/share text pure logic. Schema v4 adds `category_budgets`; backup schema v4 (older imports get none).
- `src/utils/reminders.ts` + `src/services/reminderService.ts` — Renewal reminders/reserve health/audit/vault expiry (#19): pure planning (30/7/1d 9am + overdue, private names never in notification text), local scheduling via `expo-notifications` (no push server; web = in-app lists only), resynced from AppDataContext on snapshot/pref change. Schema v3 adds `recurring_renewals.reminders_enabled` + `attachments.expiry_date`; backup schema v3.
- `src/services/` — Cross-platform backup (`expo-file-system` + `expo-sharing`), biometrics (`expo-local-authentication`), vault attachments (`expo-image-picker` + `expo-document-picker`), and env-only Supabase readiness checker.
- `src/utils/workspaces.ts` + `src/components/WorkspaceSwitcher.tsx`/`WorkspaceSheets.tsx` — Multiple workspaces (#35, ADR-003): `households` IS the workspace table, `household_id` IS the workspace id (schema/backup v8, additive lossless migration; existing household = first workspace type household). Types household/group/company (starter category templates in `seedData.buildWorkspaceCategories`, copy only); create/rename/archive/restore owner/admin-gated, archive read-only + restorable (last active cannot archive), switcher invisible with one workspace, active workspace + remembered member per workspace persisted in device prefs, scope resets to Combined on switch. Member row = membership in one workspace; `person_id` links the same person across workspaces (role per workspace, placeholder per workspace, exactly one owner per workspace). Isolation: context exposes only `scopeSnapshotToWorkspace` snapshot; both repositories reject cross-workspace author/row/reference writes and archived writes; reminders/CSV follow active workspace; backup export all-workspaces (default) or this-workspace, single/legacy (v1–v7) imports retarget into the chosen workspace with derived ids + owner demotion, all-backup restores as exported; sample data scoped/purgeable per workspace (derived seed ids, default workspace keeps legacy ids).
- `src/context/AppDataContext.tsx` — Reactive state store + household scope (`combined` | member UUID; Combined hides all private, D-7), active member + role gating, active-workspace scoping (above). `src/utils/members.ts` holds pure member/role rules (workspace-scoped) + legacy `me`/`spouse` migration (M1).
- `src/components/` — Design-system library (`Screen`/`AppHeader`/`BottomSheet`, `Button`, `Chip`/`SegmentedControl`, `Fields`, `ListRow`/`MoneyText`/`Avatar`, `Toast`, `UiPrimitives`) plus `ScopeToggle`, `QuickAddModal`, `Charts` (custom-View donut/cash-flow, D5), `DetailSheets`, `HeaderActions`. Screens compose these; no screen-local chip/input/button/sheet styles.
- `src/screens/` — `DashboardScreen` (Home), `TransactionsScreen` (Ledger), `RenewalsScreen`, `VaultScreen`, `SettingsScreen` (avatar overlay, not a tab), `OnboardingScreen` (first-run, skippable). Shared sheets: `RenewalFormSheet` (add/edit), `AccountFormSheet` (onboarding + Settings).
- `supabase/migrations/001_init.sql` + `002_member_profiles.sql` + `003_workspaces.sql` — Draft PostgreSQL schema + Row-Level Security (RLS) policies for Phase 2/3 (member-UUID `created_by`, RLS by membership in the row's workspace; draft only, not applied).
- `docs/` — Product, architecture, schema, security, and ADR documentation.
- `.agent/skills/` — Modular Google Antigravity skills for schema, sync, UI, and QA workflows.
- `tests/` — Fast Node unit tests for pure business logic.

## Core Invariants (Never Violate)
1. **Sync-Ready Metadata on EVERY Domain Table:** `id` (client UUID via `expo-crypto`, never auto-increment integers), `household_id` (**the workspace id**, #35/ADR-003; first workspace `'local-household'`), `created_by` (member UUID, `household_members.id` membership in that workspace; legacy `me`/`spouse` retired in schema v2/M1), `updated_at` (ISO UTC), `is_deleted` (`0 | 1` soft-delete flag), `visibility` (`'shared' | 'private'`, default `'shared'`). Roles owner/admin/member/viewer, exactly one active owner **per workspace** (D-2); local roles gate this device only, not security. Workspaces never mix: no cross-workspace aggregate/Combined, archived workspace read-only in UI + repository, viewer read-only in UI + repository.
2. **Soft Delete Only:** User records are archived with `is_deleted = 1` and a refreshed `updated_at` timestamp so deletions propagate in delta sync. Only demo rows marked `is_sample = 1` are purged by "Clear Sample Data".
3. **Expo Go Compatibility (Phase 1):** Do not add libraries requiring custom native code / prebuild outside Expo Go's supported SDK modules.
4. **Cross-Platform iOS & Android Rules:**
   - Wrap tab screens in `SafeAreaView` from `react-native-safe-area-context` with `edges={['top']}` (respecting notches, Dynamic Island, and gesture bars).
   - Wrap modal forms in `KeyboardAvoidingView` with `behavior={Platform.OS === 'ios' ? 'padding' : 'height'}`.
   - Gate `expo-local-authentication` and `expo-sharing` behind availability checks and `Platform.OS` guards.
   - Use `src/utils/alerts.ts` (`showMessage` / `confirmAction`) so confirmations also work on Expo Web.
   - Use SDK 58 `expo-file-system` (`File`, `Directory`, `Paths`) rather than deprecated root string APIs.
5. **Security & Privacy:** Never commit `.env`, `.env.local`, service role keys, real financial exports, or backups. Client code may only reference `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`.

## Agent Skills (`.agent/skills/`)
- [`sqlite-schema-migration`](.agent/skills/sqlite-schema-migration/SKILL.md) — Safe local SQLite schema changes + parity with `docs/SCHEMA.md` and `supabase/migrations/`.
- [`supabase-rls-sync`](.agent/skills/supabase-rls-sync/SKILL.md) — Delta sync (`updated_at > last_synced_at`), LWW conflict resolution, and RLS policy authoring.
- [`expo-ui-screen`](.agent/skills/expo-ui-screen/SKILL.md) — Cross-platform iOS/Android screen conventions, warm-ledger UI tokens, INR formatting, and `+ Quick Add` UX.
- [`qa-verify`](.agent/skills/qa-verify/SKILL.md) — Pre-commit checks: typecheck, lint, tests, `expo-doctor`, cross-platform audit, and secret leak scan.

## Further Reading
- [README.md](README.md) · [docs/DESIGN.md](docs/DESIGN.md) · [docs/PRD.md](docs/PRD.md) · [docs/COMPETITIVE_ANALYSIS.md](docs/COMPETITIVE_ANALYSIS.md) (12-competitor analysis, Now/Next/Later Epic #16; roadmap features planned, not live) · [docs/WHAT_WE_NEVER_COLLECT.md](docs/WHAT_WE_NEVER_COLLECT.md) (privacy promise: no account/SMS/ads/loan offers — update in same release as any change) · [docs/INVITES_PLAN.md](docs/INVITES_PLAN.md) (invite-members plan M1–M4; M1 N-member local model implemented, invites/sync M2/M3 planned) · [docs/COMPETITIVE_MEMBERS.md](docs/COMPETITIVE_MEMBERS.md) (members/workspaces analysis, Epic #33; #34 profiles + #35 workspaces shipped in Unreleased, rest planned; relationship label display-only, company boundary) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/SCHEMA.md](docs/SCHEMA.md) · [docs/SECURITY_AND_PRIVACY.md](docs/SECURITY_AND_PRIVACY.md) · [ADR-001](docs/DECISIONS/ADR-001-local-first-expo-sqlite.md) · [ADR-002](docs/DECISIONS/ADR-002-member-identity-uuid.md) · [ADR-003](docs/DECISIONS/ADR-003-workspaces-household-id.md) · [llms.txt](llms.txt)
