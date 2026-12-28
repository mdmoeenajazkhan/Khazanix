# Changelog

All notable changes to **Khazanix** will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
