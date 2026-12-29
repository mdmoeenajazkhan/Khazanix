# Changelog

All notable changes to **Khazanix** will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **UI-1 Design System Foundation (`docs/DESIGN.md` §4/§6, decision D1 gold/emerald):** warm-ledger light/dark/system themes with WCAG-AA-checked tokens (light `textMuted`/`primary`/`expense` darkened from the design starting values), theme choice persisted as a device preference (Settings → Appearance, both repositories), shared component library (`Screen`, `AppHeader`, `Button`/`IconButton`, `Chip`/`SegmentedControl`, `TextField`/`AmountField` with live Indian grouping/`DateField` with real-calendar validation, `BottomSheet`, `ListRow`, `MoneyText` with tabular numerals and signed amounts, `Avatar`, `Badge`, `EmptyState` with CTA, `Toast`, `Skeleton`, `ProgressBar`), all five screens + Quick Add migrated onto tokens/components with duplicated styles deleted, plain-language pass (developer strings only under Settings → Advanced), unencrypted-backup warning before JSON export, success alerts replaced by toasts, ≥44px targets with accessibility labels/states, seed category palette re-tuned for both themes (fresh installs), `app.json` `userInterfaceStyle: automatic`. No new dependencies; native date picker, haptics and swipe-to-dismiss deferred. Verified locally: typecheck, lint, 25 unit tests (incl. contrast/grouping/date/theme-resolution), expo-doctor 20/20. Not yet verified on a device/Expo Go. Version stays in Unreleased until the owner cuts a release.
- **Design Review & Phased UI Plan (`docs/DESIGN.md`):** Senior UI/UX review of v0.1.0 (findings F1–F14, P0–P2), target warm-ledger design system (light/dark/system themes, component library, plain-language rules), screen-by-screen target experience, and phased implementation plan UI-1 (design system) → UI-2 (navigation + Home) → UI-3 (capture + Ledger) → UI-4 (Renewals/Vault/Settings/onboarding) with acceptance criteria and owner decisions D1–D5. Documentation only; no app behaviour changed. Linked from README, AGENTS.md, and `llms.txt`.

## [0.1.0] - 2026-12-28

### Added
- **Project Foundation:** Initialized React Native + Expo (TypeScript) app targeting Android, iOS, and optional Expo Web/PWA using Expo Go–compatible modules only.
- **Local-First Database (`expo-sqlite`):** Versioned migration runner, repository layer, and sync-ready metadata (`id` UUID, `household_id`, `created_by`, `updated_at`, `is_deleted`, `visibility`) across all 7 domain tables (`households`, `household_members`, `accounts`, `categories`, `transactions`, `recurring_renewals`, `attachments`).
- **Core MVP Screens (Bottom Tab Navigation):**
  - **Dashboard:** Combined Household / Mine / Spouse filter toggle, Income / Expenses / Net Cash Flow / Monthly Reserve cards, category breakdown, and upcoming 30–60 day renewals.
  - **Transactions Ledger:** Fast `+ Quick Add` modal remembering the last used account and defaulting to `"shared"`, nested categories (Income, Insurance, Auto & Vehicle, Travel, Home & Living, Healthcare), Bank/Credit Card/Cash/UPI accounts, and Trip/Event tagging.
  - **Renewals & Sinking Funds:** Tracks recurring/annual obligations with due date urgency, auto-calculated monthly reserve, and Mark as Paid flow (optionally creating a matching transaction).
  - **Receipts & Policy Vault:** Local photo/PDF attachment references and policy metadata linked to transactions or renewals.
  - **Settings & Family Sync Prep:** Display name editing, currency selector (default `₹`), seed/clear sample data, JSON backup export/import, CSV export, biometric lock toggle (`expo-local-authentication`), and Supabase env-var readiness panel.
- **Sample Data:** First-run realistic Indian household seed data (salary, medical/term/vehicle insurance, car service invoice, Goa Trip 2026 expenses) with one-tap clear/reload.
- **Backup & Export:** Cross-platform JSON backup export/import and CSV transaction export via `expo-file-system`, `expo-document-picker`, and `expo-sharing`.
- **EAS & Cross-Platform Config:** Added `eas.json` (`preview` Android APK profile and iOS simulator/preview profiles), `app.json` (`NSFaceIDUsageDescription`, bundle IDs), `.env.example`, and hardened `.gitignore`.
- **Documentation & Agent Skills:** Added `AGENTS.md`, `README.md`, `llms.txt`, `docs/` (`PRD.md`, `ARCHITECTURE.md`, `SCHEMA.md`, `SECURITY_AND_PRIVACY.md`, `DECISIONS/ADR-001-local-first-expo-sqlite.md`), `supabase/migrations/001_init.sql`, and modular Antigravity skills under `.agent/skills/`.
- **Unit Tests:** Pure-logic tests covering sinking-fund math, soft-delete/LWW sync helpers, and backup/CSV formatting.
