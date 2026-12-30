# Product Requirements Document (PRD) — Khazanix

**Version:** 0.2.0 + Unreleased M1 (local-first household; competitive roadmap Epic #16)  
**Platforms:** Android & iOS (Expo Go + EAS), optional Expo Web/PWA  
**Default Locale / Currency:** Indian English (`en-IN`) / INR (`₹`)

## 1. Problem Statement
Couples and families in India juggle salaries, UPI/card spends, weekend trips, vehicle servicing, and irregular annual insurance premiums across spreadsheets, emails, and memory. Commercial finance apps often demand bank credentials or SMS access, push ads or loan/investing offers, or lack private-vs-shared visibility and sinking-fund math for annual renewals. Khazanix position (see [COMPETITIVE_ANALYSIS.md](COMPETITIVE_ANALYSIS.md)): private, local-first, India-first household money — no SMS access, no ads, no lending/investing funnel, no account required; see [WHAT_WE_NEVER_COLLECT.md](WHAT_WE_NEVER_COLLECT.md).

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
- **Backup & Restore:** Password-encrypted backup export/import (#21: AES-256-GCM + scrypt, no recovery), plain JSON export kept with warning, older plain backups import with warning, last-backup age + 30-day nudge, import report counts; CSV export via `expo-file-system` + `expo-sharing`. No automatic cloud backup (no account/Drive/iCloud SDK); reminder only. Vault files are not in backups, only their details.
- **Settings & Members:** Edit household name, manage members (add/rename/role/remove/set active, owner/admin gated), change currency, biometric lock toggle (`expo-local-authentication`), and env-only Supabase readiness readout.

### Phase 2 — Family Cloud Sync
- **Members & invites:** "As a Primary user I should be able to add or invite members via invite." M1 (N-member local model) is implemented: the primary user (owner) can add/rename/re-role/remove members on this device with owner/admin/member/viewer roles, dynamic Combined + per-member scopes, and private entries hidden outside their creator's view (D-2/D-4/D-7 decided). Inviting members to join from their own phones is **not** implemented yet — it needs M2 auth/sync then M3 invites per [INVITES_PLAN.md](INVITES_PLAN.md) (D-1/D-3/D-5/D-6 open). Single-device, no accounts today.
- Supabase Auth (email magic link / OTP) for household members, linked via `household_members.auth_user_id`.
- Delta sync (`updated_at > last_synced_at`) with offline write queue and Last-Write-Wins (LWW) conflict resolution.
- Row-Level Security enforcing `shared` vs `private` visibility across household members.
- Encrypted Supabase Storage bucket for vault PDFs and receipt images.

### Competitive roadmap — Now / Next / Later (Epic #16, planned, not implemented)
Full analysis: [COMPETITIVE_ANALYSIS.md](COMPETITIVE_ANALYSIS.md) (12 competitors, matrix, gaps, differentiators, anti-patterns, sources). Each item is tracked as a GitHub story/task with acceptance criteria; nothing below is live until its issue closes.
- **Now:** #17 privacy-safe capture assist — **shipped in Unreleased** (paste a bank/UPI message in Quick Add to pre-fill an entry; Settings → Import & Capture imports bank-statement / Money Manager / Ivy CSV with row review, duplicate detection, category rules learned from user corrections, import report + batch undo; all rows land in one user-picked account, file account name kept in the note; never SMS inbox permission, OTP/failed messages never parse). Share-sheet capture is not included. #19 renewal reminders + reserve health + vault expiry — **shipped in Unreleased** (local on-device reminders 30/7/1 days before due at 9am, opt-in in Settings, per-renewal opt-out, private names never in notification text, permission denial falls back to in-app due lists; reserve-health “set aside ₹X more” on Home/Renewals; annualised audit by provider; price-change note from linked payments; vault expiry dates + expiring-soon list; schema v3 + backup v3). #18 category budgets with pace + monthly household review — **shipped in Unreleased** (household budgets in Combined scope count shared spend; personal budgets only in that member's scope incl. their private spend; parent budgets include child spend, totals count outermost only; optional one-month rollover of unspent amount; Home budget strip with plain-language pace + renewals set-aside as one monthly picture; monthly review vs last month with movers, budget hits/misses, renewals paid/upcoming, top trip, shareable text with amounts optional; schema v4 + backup v4, older backups import with no budgets). #20 search, tags, split transactions and recurring templates — **shipped in Unreleased** (Ledger search over title/notes/category/account/tags, tag filter + totals in Ledger and monthly review, split lines summing exactly to the total with balances counting the total once and category/budget aggregation by line, weekly/monthly recurring templates generating due drafts for Confirm/Skip — never silent posting; tags/split lines are JSON columns on transactions, templates are a sync-metadata table; schema v5 + backup v5, v1–v4 import with defaults; CSV export one row per split line, re-import regroups). #21 encrypted backup + restore confidence — **shipped in Unreleased** (AES-256-GCM + scrypt N=32768 via audited @noble/ciphers/@noble/hashes, random salt/nonce from expo-crypto, versioned envelope with header bound as GCM additional data, wrong-password/tamper imports nothing, plain export kept as warned advanced option, last-backup age persisted in both repositories with 30-day nudge, import report counts, restore-drill steps in README; no auto-backup to Drive/iCloud — reminder only, stated honestly). Remaining Now: #25 device smoke, screenshots, store-readiness (#24 closed).
- **Next:** #22 goals engine reusing the reserve math + manual net-worth snapshot + FY/80C/80D summary export (summary only, no advice) · #23 two-phone sync preserving scopes/private hiding, building on INVITES_PLAN M2–M4 (E2EE vs RLS decision required).
- **Later (only on evidence):** optional Account-Aggregator import via a partner, paid tier for sync/backup hosting (local core + export always free), widgets, Hindi UI, on-device vault OCR-lite.
- **Explicit non-goals:** SMS inbox permission, ads/entry caps, loan/MF/insurance distribution, credit-score checks, live portfolio/market tracking, friend-group IOUs, bank-login/Gmail scraping, cloud account required to start.

## 4. Acceptance Criteria (Phase 1)
- [x] Runs cleanly in Expo Go on both Android and iOS with zero custom native code.
- [x] All 8 domain tables include `id` (UUID), `household_id`, `created_by`, `updated_at`, `is_deleted`, and `visibility`.
- [x] Monthly reserve calculation matches `amount / months_in_cycle` (annual ÷ 12, half-yearly ÷ 6, quarterly ÷ 3, monthly ÷ 1).
- [x] Marking a renewal paid advances `next_due_date` safely (clamping month-end dates) and optionally logs an expense transaction linked via `renewal_id`.
- [x] Exporting JSON → importing JSON merges cleanly with zero duplicate rows using LWW.
- [x] Deleting a record sets `is_deleted = 1` instead of hard-deleting user rows.
- [x] Clearing sample data removes demo transactions/renewals/attachments and the sample accounts, while preserving household profile, user accounts, and categories (a sample account referenced by a user record is kept rather than orphaning it).
- [x] No secrets, service role keys, or real financial files are committed to git.
