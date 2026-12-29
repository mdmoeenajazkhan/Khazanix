# Product Requirements Document (PRD) — Khazanix

**Version:** 0.1.0 (Phase 1 Local-First MVP)  
**Platforms:** Android & iOS (Expo Go + EAS), optional Expo Web/PWA  
**Default Locale / Currency:** Indian English (`en-IN`) / INR (`₹`)

## 1. Problem Statement
Couples and families in India juggle salaries, UPI/card spends, weekend trips, vehicle servicing, and irregular annual insurance premiums across spreadsheets, emails, and memory. Commercial finance apps often demand bank credentials, push ads, or lack private-vs-shared visibility and sinking-fund math for annual renewals.

## 2. Personas
1. **Primary Owner:** Sets up the household, accounts, categories, annual policies (term life, family floater medical, car insurance), manages members and backups, logs daily spends, and prepares tax/trip summaries.
2. **Household members (admin/member/viewer):** Spouse, parents, or other family added by the owner/admin. Members/admins log shared or personal expenses quickly via `+ Quick Add`; viewers look without editing. Today they share one device; joining from their own phone arrives with invites (M3).

## 3. Scope Breakdown

### Phase 1 — Local-First MVP (Current)
- **Onboarding (UI-4/D4):** Works 100% offline. First run is skippable setup (household/member names → add real accounts with opening balances, or explicitly explore with labelled sample data → app-lock offer + backup reminder). Sample data is opt-in only, bannered, and one-tap removable including sample accounts. Existing installs are never forced through onboarding.
- **Dashboard:** Combined + per-member filter toggle, KPI cards (Income, Expenses, Net Cash Flow, Monthly Reserve Needed), parent-category breakdown bars, and upcoming 30–60 day renewals.
- **Transactions Ledger:** Fast `+ Quick Add` modal remembering the last used account and defaulting to `shared`, nested categories (Income, Insurance, Auto & Vehicle, Travel, Home & Living, Healthcare), Bank/Credit Card/Cash/UPI accounts, Trip/Event tagging (e.g., `Goa Trip 2026`), search/filter, and soft delete.
- **Renewals & Sinking Funds:** Track irregular/annual obligations, due dates, frequency, auto-calculated monthly reserve (`annual / 12`), urgency badges, and **Mark as Paid** flow (advances due date and optionally creates a matching transaction).
- **Receipts & Policy Vault:** Store local photo/PDF attachments or metadata/notes linked to transactions or renewals, with native share/open sheet.
- **Backup & Restore:** Export/Import JSON backup (LWW merge) and export active transactions to CSV via `expo-file-system` + `expo-sharing`.
- **Settings & Members:** Edit household name, manage members (add/rename/role/remove/set active, owner/admin gated), change currency, biometric lock toggle (`expo-local-authentication`), and env-only Supabase readiness readout.

### Phase 2 — Family Cloud Sync
- **Members & invites:** "As a Primary user I should be able to add or invite members via invite." M1 (N-member local model) is implemented: the primary user (owner) can add/rename/re-role/remove members on this device with owner/admin/member/viewer roles, dynamic Combined + per-member scopes, and private entries hidden outside their creator's view (D-2/D-4/D-7 decided). Inviting members to join from their own phones is **not** implemented yet — it needs M2 auth/sync then M3 invites per [INVITES_PLAN.md](INVITES_PLAN.md) (D-1/D-3/D-5/D-6 open). Single-device, no accounts today.
- Supabase Auth (email magic link / OTP) for household members, linked via `household_members.auth_user_id`.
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
