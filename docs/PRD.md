# Product Requirements Document (PRD) — Khazanix

**Version:** 0.1.0 (Phase 1 Local-First MVP)  
**Platforms:** Android & iOS (Expo Go + EAS), optional Expo Web/PWA  
**Default Locale / Currency:** Indian English (`en-IN`) / INR (`₹`)

## 1. Problem Statement
Couples and families in India juggle salaries, UPI/card spends, weekend trips, vehicle servicing, and irregular annual insurance premiums across spreadsheets, emails, and memory. Commercial finance apps often demand bank credentials, push ads, or lack private-vs-shared visibility and sinking-fund math for annual renewals.

## 2. Personas
1. **Primary Owner (`me`):** Sets up household accounts, categories, annual policies (term life, family floater medical, car insurance), logs daily spends, manages backups, and prepares tax/trip summaries.
2. **Spouse (`spouse`):** Logs shared or personal expenses quickly via `+ Quick Add` on their own phone, views combined household cash flow and upcoming renewal dates, and accesses linked policy documents/helplines.

## 3. Scope Breakdown

### Phase 1 — Local-First MVP (Current)
- **Onboarding (UI-4/D4):** Works 100% offline. First run is skippable setup (household/member names → add real accounts with opening balances, or explicitly explore with labelled sample data → app-lock offer + backup reminder). Sample data is opt-in only, bannered, and one-tap removable including sample accounts. Existing installs are never forced through onboarding.
- **Dashboard:** Combined / Mine / Spouse filter toggle, KPI cards (Income, Expenses, Net Cash Flow, Monthly Reserve Needed), parent-category breakdown bars, and upcoming 30–60 day renewals.
- **Transactions Ledger:** Fast `+ Quick Add` modal remembering the last used account and defaulting to `shared`, nested categories (Income, Insurance, Auto & Vehicle, Travel, Home & Living, Healthcare), Bank/Credit Card/Cash/UPI accounts, Trip/Event tagging (e.g., `Goa Trip 2026`), search/filter, and soft delete.
- **Renewals & Sinking Funds:** Track irregular/annual obligations, due dates, frequency, auto-calculated monthly reserve (`annual / 12`), urgency badges, and **Mark as Paid** flow (advances due date and optionally creates a matching transaction).
- **Receipts & Policy Vault:** Store local photo/PDF attachments or metadata/notes linked to transactions or renewals, with native share/open sheet.
- **Backup & Restore:** Export/Import JSON backup (LWW merge) and export active transactions to CSV via `expo-file-system` + `expo-sharing`.
- **Settings & Sync Prep:** Edit household/member display names, change currency, biometric lock toggle (`expo-local-authentication`), and env-only Supabase readiness readout.

### Phase 2 — Family Cloud Sync
- **Members & invites (planned):** "As a Primary user I should be able to add or invite members via invite." Audit, options, and phased plan (M1 N-member local model → M2 auth/sync → M3 invites → M4 hardening; owner decisions D-1–D-7 open) in [INVITES_PLAN.md](INVITES_PLAN.md). Not implemented: today the household is fixed two-member (`me`/`spouse`), single-device, no accounts.
- Supabase Auth (email magic link / OTP) for `me` and `spouse`.
- Delta sync (`updated_at > last_synced_at`) with offline write queue and Last-Write-Wins (LWW) conflict resolution.
- Row-Level Security enforcing `shared` vs `private` visibility across household members.
- Encrypted Supabase Storage bucket for vault PDFs and receipt images.

### Phase 3 — Automation & Insights
- Local renewal push notifications (30d / 7d / 1d before due date).
- On-device CSV/bank statement import helpers.
- Password-encrypted JSON backup archives (AES-GCM).
- Trip-level & FY tax-section (80C/80D) summary exports.

## 4. Acceptance Criteria (Phase 1)
- [x] Runs cleanly in Expo Go on both Android and iOS with zero custom native code.
- [x] All 7 domain tables include `id` (UUID), `household_id`, `created_by`, `updated_at`, `is_deleted`, and `visibility`.
- [x] Monthly reserve calculation matches `amount / months_in_cycle` (annual ÷ 12, half-yearly ÷ 6, quarterly ÷ 3, monthly ÷ 1).
- [x] Marking a renewal paid advances `next_due_date` safely (clamping month-end dates) and optionally logs an expense transaction linked via `renewal_id`.
- [x] Exporting JSON → importing JSON merges cleanly with zero duplicate rows using LWW.
- [x] Deleting a record sets `is_deleted = 1` instead of hard-deleting user rows.
- [x] Clearing sample data removes demo transactions/renewals/attachments and the sample accounts, while preserving household profile, user accounts, and categories (a sample account referenced by a user record is kept rather than orphaning it).
- [x] No secrets, service role keys, or real financial files are committed to git.
