# Khazanix — Competitive Analysis (Product Owner view)

**Date:** 2026-12-30 · **Scope:** Current (2026) competitors for an Indian household
**Khazanix baseline (v0.2.0 + Unreleased M1, main `6b25465`):** Local-first Personal & Family Finance, INR/en-IN, Combined + per-member scopes (private entries hidden outside their creator's view; M1 N-member local model with owner/admin/member/viewer roles shipped in Unreleased), Dashboard / Ledger / Renewals (sinking-fund monthly reserve) / Vault (receipts & policies) / Settings, biometric lock, JSON last-write-wins backup import/export + CSV export, Expo React Native + web demo (Cloudflare Workers), AGPL-3.0, no accounts, no sync/invites yet (M2/M3 planned), no bank/SMS/UPI auto-capture, no budgets/goals engine beyond renewals reserve, no investments/net-worth tracking, no notifications/reminders engine yet.

> Prices/features below were checked Dec 2026 via official/store pages and dated Dec-2026 comparisons citing them. Indian fintech pricing changes often (intro offers, in-app-only prices); verify in-app before quoting externally. Sources are listed per competitor and in §8.

---

## 1. Executive takeaway

India personal finance has split into **three jobs**, and no app does all three well:

1. **Auto-tracking daily spend** — axio (Walnut) / Moneyview via SMS; Fold via RBI Account Aggregator (AA). Free, because the tracker is a funnel into credit/investing.
2. **Investing + net worth** — INDmoney / ET Money / Groww. Free core, monetised by brokerage/distribution/advisory.
3. **Budgeting method / household dashboard** — YNAB / Monarch (US, ~$100/yr, bank-sync via Plaid/MX — not usable for Indian UPI households); Money Manager (manual ledger, the Indian household default by habit).

**The gap Khazanix can own is real and currently unoccupied:** a *private, local-first, India-first household* app — Combined + per-member scopes with genuine private-entry hiding, renewals sinking-fund reserve, and a document vault — with **no SMS inbox access, no lending upsell, no ads, no data sale, and no account required**. Every Indian auto-tracker now sits inside a lending/investing super-app; every local-first/open-source app (Actual, Firefly III, Cashew, Ivy) is single-person, non-Indian (no UPI/renewals/insurance-premium mental model), and has no spouse-scope concept. Ivy Wallet's abandonment (unmaintained since Nov 2024, repo archived 2026) proves demand for that niche and the sustainability risk of doing it free with no model.

Khazanix will **lose** on capture convenience (manual vs automatic) and on net-worth breadth. It should not try to win those head-on (SMS scraping / AA FIU licensing / brokerage are regulatory + trust traps for an AGPL indie product). It wins by making manual capture *fast enough* (paste-a-UPI-SMS parser on-device, statement CSV import, quick-add), making the household view *the product* (scopes, shared renewals, vault, monthly household review), and making privacy *verifiable* (local-first, export everything, optional E2EE sync later).

---

## 2. Competitor set (12)

### A. Indian auto-tracking / UPI / SMS / AA

#### 1. axio (formerly Walnut) — the SMS tracker inside a lending app
- **Positioning:** "Automatic UPI and card tracking, free, no bank login." Walnut + Capital Float + Walnut 369 unified as axio (Jul 2022); Amazon completed acquisition of Axio Sep 2025. Tracker now shares the app with Pay Later, personal loans (14–35% APR) and FDs.
- **Capture:** Reads transactional bank/UPI SMS on Android (50+ banks, GPay/PhonePe/Paytm), auto-categorises, manual correction, custom categories/tags, bill-split, receipt attach. No bank login.
- **Household:** Bill splitting only; no spouse/family scopes or shared ledger.
- **Budgets/goals:** Budgets/spending limits, 30-day cash forecast (per comparisons); no sinking-fund reserve.
- **Renewals:** Bill + credit-card due reminders.
- **Investments/net worth:** FDs as a product to sell, not a neutral net-worth view.
- **Reports:** Category spend views.
- **Privacy/data:** SMS permission = whole inbox incl. OTPs (Android grants per-category, not per-sender); data lives in a lending business — credit offers inside the tracker are the business model.
- **Pricing/platform:** Tracker free, no IAP/subscription; credit priced separately. Android in practice; iOS listing unverified Nov–Dec 2026 (SMS API doesn't exist on iOS).
- **Lesson for Khazanix:** The convenience benchmark users will compare against — and the trust anti-pattern. "Free because we sell you loans" is exactly the wedge for a privacy-first alternative.

#### 2. Moneyview — SMS tracker + credit score + loans
- **Positioning:** Money manager inside a lending app; closest axio alternative.
- **Capture:** Transactional SMS auto-categorisation (Android), bill/card reminders.
- **Household/budgets/renewals:** Budgets + reminders; no family scopes.
- **Investments/net worth:** Credit-score checks, personal loans/financial products; not a neutral net-worth tracker.
- **Privacy/pricing/platform:** Free tracking; monetised via loans/products; SMS permission required; Android-centric.
- **Lesson:** Same funnel pattern as axio. Two of India's most-used trackers are credit funnels — a clean, no-upsell tracker is differentiated by business model alone.

#### 3. Fold Money — the Account Aggregator tracker (most important Indian comparator)
- **Positioning:** "Every bank, UPI and card spend + net worth in one view, no SMS scraping, no password sharing." Google Play Best Everyday Essential App India 2024; 4.5★ both stores (Dec 2026).
- **Capture:** Bank data via RBI AA framework (OTP consent, revocable, Fold is a certified FIU + SEBI RIA, Sahamati member; data in AWS India, AES-256); credit-card spends via connected Gmail alert/statement emails. Manual add only for PPF/FD/property/gold.
- **Household:** "Spaces" combined family view (per comparisons) — closest Indian analogue to Khazanix scopes, but cloud/account-based.
- **Budgets/goals:** Tracking + budgets free; recurring-expense/subscription detection (rent, EMI, OTT, SIP, insurance premiums), balance alerts.
- **Renewals:** Insurance policies in one place with premiums/renewal dates/cover; recurring detection — overlaps Khazanix Renewals+Vault, but auto-detected rather than reserve-planned.
- **Investments/net worth:** MF, stocks, EPF, NPS, FD, loans, CIBIL, net worth auto-updating.
- **Reports:** Cash-flow + category insights, search/filter across accounts, notes/tags/receipts/groups.
- **Privacy/data:** Read-only, consent-based, revocable — genuinely better than SMS. Still: cloud account, full financial graph on their servers, Gmail access for cards.
- **Pricing/platform:** Free tracking/budgets; Fold Plus ₹349/mo or ₹999/yr (per Nov 2026 comparison; verify). iOS + Android + web (Plus, QR login), widgets.
- **Lesson:** Fold sets the modern Indian expectation: automatic, consent-based, net-worth-complete. Khazanix cannot match AA without FIU licensing/partner + cloud + compliance — and shouldn't pretend to. Differentiate on *locality + household scopes + reserve planning*, not on aggregation breadth. Fold's Spaces + insurance tracker validate Khazanix's family/renewals/vault instincts.

#### 4. INDmoney — family net worth + investing
- **Positioning:** "See your entire financial life in one place — for you and your family."
- **Capture:** Links demat/bank/MF folios via depositories + AA; consented SMS/email auto-tracking also in privacy policy (per comparisons).
- **Household:** Personal ↔ Family net-worth switch — combined family wealth view. Validates Combined scope, but it's wealth aggregation, not shared daily ledger/scopes with privacy hiding.
- **Budgets/goals:** Goal tracking, financial-health view; daily budgeting is not the centre.
- **Renewals:** Liabilities (cards/loans) auto-synced; no sinking-fund reserve.
- **Investments/net worth:** Best-in-class breadth: stocks across demats, external MF, bank/FD, bonds, PMS, NPS, real estate (manual), cards, loans; XIRR vs benchmark, diversification, future net-worth projection.
- **Privacy/pricing/platform:** Free; zero-commission direct MF, ₹0 demat AMC, brokerage 0.1%/₹20 cap. SEBI-registered broker/DP. iOS/Android/web.
- **Lesson:** If Khazanix ever adds net worth, INDmoney is the bar — so add only a *manual, local* assets/liabilities snapshot (no live prices, no linking) and explicitly not compete as an aggregator.

#### 5. ET Money — tracking + investing + advisory
- **Positioning:** Investing-first super-app (360 ONE WAM / Times group lineage) with legacy SMS expense tracker.
- **Capture:** SMS/email auto-categorisation.
- **Household:** No family scopes.
- **Budgets/goals:** Budget limits, goal-based SIPs, tax-saving, bill reminders.
- **Renewals:** Bill reminders; insurance sold, not vaulted neutrally.
- **Investments/net worth:** Direct MF (1,600+ funds, zero commission), NPS, FD, bonds, global stocks; EPF/NPS tracking, portfolio health check.
- **Privacy/pricing/platform:** Free tracker + direct MF; Genius advisory ₹249/mo billed quarterly (≈₹2,988/yr; ₹99/mo intro for new members reported). iOS/Android.
- **Lesson:** "Free tracker + paid advice" is the other Indian monetisation pattern. Khazanix's no-advice, no-distribution stance is a trust feature — say so plainly.

#### 6. Jupiter (and Fi) — neobank Pots/Jars budgeting
- **Positioning:** Jupiter: digital account/wallet (PPI, RBI-authorised issuer; not a bank) with Pots; Fi: Federal Bank-partnered savings with FIT Rules/Jars. Both: budgeting *inside* the account where money sits.
- **Capture:** Native — UPI/card spends on their own account auto-categorise; Jupiter also aggregates external accounts/MF/FD/cards/loans for net worth (per UNSGSA Jun 2026).
- **Household:** Single-user accounts; no spouse scopes.
- **Budgets/goals:** Pots (up to 10, goal/spend, target+date, auto-save booster, auto-top-up, spend-from-Pot) / Fi Jars + FIT Rules ("save ₹50 per food order"). This is the closest mainstream analogue to Khazanix's renewals reserve — but funded from a real balance, not a planning reserve across accounts.
- **Renewals:** Bill auto-pay/mandates in one view (Jupiter strength per comparisons).
- **Investments/net worth:** MF/gold/FD recommendations, invest-as-you-spend from ₹10, credit card + credit health, mini-loans.
- **Privacy/pricing/platform:** Zero-balance, rewards up to 5% UPI (Jupiter wallet); monetised via interchange/credit/products. iOS/Android.
- **Lesson:** Pots prove Indian users understand envelope/reserve mental models. Khazanix's reserve should feel like Pots — named, target, monthly set-aside, progress — without requiring moving money into a new account. That's a genuine advantage: reserve planning across *existing* accounts.

### B. Household / couples budgeting

#### 7. Money Manager (Realbyte) — the manual-ledger incumbent
- **Positioning:** Detailed manual account book since 2010; the app Indian households already know. (Note: many similarly-named clones exist; Realbyte is the incumbent.)
- **Capture:** Manual double-entry-style (expense out of cash/bank/card, transfers between accounts); recurring entries; Excel backup/restore. No live shared ledger.
- **Household:** None — one person's book, sometimes shared by handing over the phone/export.
- **Budgets/goals:** Category budgets, monthly/yearly reports, multi-account.
- **Renewals:** Recurring entries; no reserve/sinking fund, no vault.
- **Investments/net worth:** Account balances only.
- **Privacy/pricing/platform:** Local/manual (privacy by default, though closed-source); free with ads, Premium ₹219/mo or ₹1,799/yr (India App Store, Nov 2026). iOS/Android.
- **Lesson:** The real switching competitor for Khazanix's target user is not Fold — it's Money Manager + a spreadsheet + WhatsApp. Beat it on: spouse scopes, renewals reserve, vault, no ads, plain language, and import path (CSV/Excel import from Money Manager is a table-stakes migration feature).

#### 8. YNAB — zero-based method, couples via Together
- **Positioning:** "Give every dollar a job" — assign money you already have; method + education, not just software.
- **Capture:** Bank Direct Import (Plaid/MX, US/CA/EU-centric) + manual; not viable for Indian UPI/banks.
- **Household:** YNAB Together — 1 subscription, up to 6 people, separate logins/plans; group manager sees all plans (privacy asymmetry worth noting vs Khazanix private hiding).
- **Budgets/goals:** Strict zero-based categories with rollover/targets — the gold standard Khazanix's reserve borrows from (sinking funds are a YNAB concept: "true expenses").
- **Renewals:** Targets for irregular bills = sinking funds.
- **Investments/net worth:** Net-worth report only; deliberately not an investment tracker.
- **Privacy/pricing/platform:** Cloud account; $14.99/mo or $109/yr, 34-day trial no card. Web/iOS/Android.
- **Lesson:** Borrow the *method language* (true expenses, monthly set-aside, age-of-money-style buffer) in plain Indian-household words; don't borrow US pricing or bank-sync dependence. YNAB proves households pay ~$100/yr for a method that works — Khazanix's eventual paid tier (if any) should sell sync/convenience, never the core ledger.

#### 9. Monarch Money — household dashboard automation
- **Positioning:** One clean household dashboard; automation over friction (post-Mint successor).
- **Capture:** Plaid/Finicity/MX bank+card+investment sync (North America).
- **Household:** Household members free under 1 subscription, separate logins, one shared dashboard/budget; Dec 2026 Shared Views: label accounts/transactions yours/mine/shared and filter by owner — **direct validation of Khazanix Combined + per-member**, except Monarch is full-visibility (labels, not hiding) and cloud-based.
- **Budgets/goals:** Flex or Category budgets with rollover, goals with monthly contribution, cash-flow projections.
- **Renewals:** Recurring detection/subscription view.
- **Investments/net worth:** Investments, home value, crypto, net worth; Plus adds forecasting/business P&L.
- **Privacy/pricing/platform:** Cloud, aggregator credentials; Core $99.99/yr, Plus $199.99/yr, $14.99/mo, 7-day trial. Web/iOS/Android.
- **Lesson:** Monarch's Shared Views shipping in 2026 means "yours/mine/ours" is now a mainstream expectation — Khazanix already has it, with stronger privacy (hiding, local). Market that explicitly; add owner-filtered reports to match.

#### 10. Splitwise — shared-expense IOU ledger
- **Positioning:** Who-owes-whom for groups/couples/trips since 2011; network effect ("friends already have it").
- **Capture:** Manual (receipt scan/itemise Pro; US bank import Pro; Splitwise Card US).
- **Household:** Groups with equal/%/share/exact splits, Simplify Debts, recurring bills, settle-up (Venmo/PayPal US; in India effectively record-only + UPI outside app).
- **Budgets/goals/renewals/investments:** None — deliberately not a budgeting app. No admins (any member can edit/delete — a trust flaw).
- **Privacy/pricing/platform:** Cloud account required; free = ads + **4 expenses/day cap** (2026 tightening alienating users), Pro $4.99/mo or $39.99/yr *per user*. Web/iOS/Android.
- **Lesson:** Indian couples use Splitwise for shared costs because nothing household-native exists. Khazanix should absorb the *light* version — "paid by me / for household / settle this month" inside scopes — without becoming an IOU app for friend groups. Splitwise's free-tier tightening is a cautionary tale: never cap core entries.

### C. Local-first / open-source privacy

#### 11. Actual Budget — local-first envelope budgeting (closest philosophy)
- **Positioning:** 100% open-source (MIT, since 2022) YNAB alternative; ~30k GitHub stars.
- **Capture:** Manual + CSV/QIF/OFX/QFX/CAMT import; optional bank sync via *your own server + your own API keys* (Enable Banking EU, SimpleFIN NA, Akahu NZ, Pluggy Brazil — **no India option**).
- **Household:** Multi-device sync of one budget; no spouse scopes/roles.
- **Budgets/goals:** Zero-based envelopes, rollovers, schedules, split transactions.
- **Renewals:** Scheduled transactions.
- **Investments/net worth:** Net-worth + cash-flow reports.
- **Privacy/data:** Local-first CRDT + SQLite, works offline, optional E2EE sync via self-hosted tiny sync server; data never needs a vendor cloud.
- **Pricing/platform:** Free; paid only if you pay a host (e.g. PikaPods). Desktop (Win/Mac/Linux) + web; mobile via web/third-party — **no polished native mobile capture**, its biggest weakness vs Khazanix.
- **Lesson:** The architecture North Star for Khazanix Phase 2 sync: local-first, E2EE, self-hostable/optional server, import-first capture. Khazanix's edge: native mobile + India household model Actual will never build.

#### 12. Cashew (+ Firefly III / Ivy Wallet) — offline mobile / self-hosted ledger
- **Cashew:** Beautiful offline-first expense/budget tracker (Flutter), flexible-period budgets (monthly/weekly/custom/trip), category limits, goals, CSV/Google Sheets import, multi-currency. Free; Pro $1.49/mo, $11.99/yr, $19.99 once (US App Store). iOS/Android/web PWA. Caveat: older code GPL-3.0 public, current app code not public (per Nov 2026 check) — privacy claim weaker than Khazanix AGPL. Single-person, no scopes, no renewals reserve/vault, no India model.
- **Firefly III:** Self-hosted (AGPL-3.0, PHP/Laravel, Docker) double-entry ledger: budgets, rules engine, recurring, piggy-bank goals, bills, REST API, importer. Server-only, no offline, no first-party mobile app, setup weight (4 containers) — powerful for homelab users, wrong shape for a spouse-friendly household app.
- **Ivy Wallet:** Was the polished open-source (GPL-3.0) manual Android tracker (accounts, planned payments, budgets, CSV/Sheets/Excel export, 100k+ installs, 4.83★). **Unmaintained since 5 Nov 2024; repo archived read-only 2026.** Users are actively looking for a maintained successor — a ready-made audience for Khazanix if CSV import from Ivy/Money Manager exists.
- **Lesson:** Local-first users exist and pay small Pro prices (Cashew) — but they churn when maintenance stops. Sustainability (even a modest paid sync/hosting tier later) is a feature; promise export + AGPL so users are never trapped.

*Also considered, not in top 12:* Groww (investing-first, no budgeting centre — same lesson as ET Money), Fi (covered with Jupiter), Wallet by BudgetBakers / Spendee (paid family sharing + bank sync, weak India/UPI fit), Monefy (manual, no shared ledger).

---

## 3. Comparison matrix (condensed)

| App | Capture | Household scopes | Budget/reserve | Renewals | Net worth | Privacy model | Price | Platform |
|---|---|---|---|---|---|---|---|---|
| axio (Walnut) | SMS auto | Split only | Limits | Bill/card reminders | No (sells FD/credit) | SMS inbox → lending co. | Free (credit funnel) | Android |
| Moneyview | SMS auto | No | Budgets | Reminders | Credit score | SMS → lending co. | Free (loan funnel) | Android |
| Fold | AA + Gmail cards | Spaces (cloud) | Budgets, recurring detect | Insurance tracker | Yes, auto | Cloud, consent/revocable | Free; Plus ₹349/mo·₹999/yr* | iOS/Android/web |
| INDmoney | AA/depository link | Family net worth | Goals | Liabilities sync | Yes, best breadth | Cloud broker | Free; brokerage | iOS/Android/web |
| ET Money | SMS/email | No | Limits, goal SIP | Bill reminders | MF/NPS/EPF | Cloud distributor | Free; Genius ₹249/mo | iOS/Android |
| Jupiter/Fi | Own-account native | No | Pots/Jars envelopes | Auto-pay/mandates | Aggregated view | Neobank cloud | Zero-balance, rewards | iOS/Android |
| Money Manager | Manual | No | Category budgets | Recurring entries | Balances only | Local, closed, ads | Free+ads; ₹219/mo | iOS/Android |
| YNAB | Plaid/MX (non-IN) | Together ≤6, mgr sees all | Zero-based targets | Sinking-fund targets | Report only | Cloud | $109/yr | Web/iOS/Android |
| Monarch | Plaid/MX (non-IN) | Yours/mine/shared labels | Flex/Category + goals | Recurring detect | Yes | Cloud aggregator | $99.99/yr Core | Web/iOS/Android |
| Splitwise | Manual | Groups, IOU settle | No | Recurring bills | No | Cloud account | Free 4/day+ads; Pro $39.99/yr/user | Web/iOS/Android |
| Actual Budget | Import; BYO sync keys | No | Zero-based envelopes | Schedules | Reports | **Local-first E2EE, MIT** | Free (self-host) | Desktop/web |
| Cashew | Manual/CSV | No | Flexible budgets/goals | Recurring | Basic | Offline; current code closed | Free; Pro $11.99/yr | iOS/Android/web |
| **Khazanix** | **Manual quick-add** | **Combined + per-member + private hiding** | **Renewals reserve** | **Reserve + vault** | No | **Local-first, AGPL, no account** | Free (AGPL) | Android/iOS (Expo) + web demo |

\* Verify in-app; comparison-sourced.

---

## 4. Table-stakes gaps vs Khazanix (users will expect these)

1. **Capture speed** — every competitor either auto-captures or has widgets/shortcuts/receipt scan. Manual-only without assist = abandonment. Mitigate without SMS permission: on-device paste/share-sheet parser for UPI/bank SMS text, bank-statement CSV import with dedupe + category rules, home-screen widget/quick-add, recurring templates. (Notification-listener capture is possible on Android but permission-sensitive; treat as opt-in experiment, not core.)
2. **Budgets with pace** — category monthly limits, spent/left, "spending too fast" pace (Money Manager, Cashew, Fold, Monarch all have it). Khazanix has reserve but no everyday budget guardrails.
3. **Reminders/notifications** — bill/renewal/card-due reminders are universal (axio, Fold, ET). A renewals product without due notifications is incomplete.
4. **Reports/insights** — month vs last month, category trend, household review. Monarch/Fold/YNAB set expectation of a monthly story, not just charts.
5. **Search/filter + split transactions + tags** — table stakes in Actual/Firefly/Fold.
6. **Backup that survives phone loss** — local-only + manual JSON export will lose a household's data once and lose the household forever. Encrypted auto-backup to user's own Drive/iCloud/file (Cashew/Ivy-successor pattern) before any sync server.
7. **Import/migration** — Money Manager Excel/CSV, Ivy CSV, generic bank CSV. No import = no switchers.
8. **Multi-device / spouse device** — Combined scope on one shared phone is a start; two phones is the real household shape (Monarch/YNAB/Splitwise/Fold Spaces all assume it). This is Phase 2 sync — E2EE, local-first (Actual pattern), scopes+private hiding preserved.
9. **Net-worth snapshot** — even manual assets/liabilities (FD, MF value, loan balance, gold) updated monthly; INDmoney/Fold trained users to ask "what are we worth?" Khazanix can answer locally/manually without aggregation.
10. **Goals beyond renewals** — emergency fund, travel, school fees (Jupiter Pots / YNAB targets pattern), reusing the reserve engine.

## 5. Differentiators Khazanix can own

1. **Privacy you can verify** — local-first, no account, no SMS permission, no ads, no lending/investing funnel, AGPL, export everything. Position explicitly against axio/Moneyview ("free tracker inside a loan app") and cloud aggregators. Publish a plain-language "what we never collect" page.
2. **Household scopes with real privacy** — Combined + per-member + private entries hidden outside owner scope. Monarch labels, YNAB manager-sees-all, Fold Spaces is cloud; nobody does local + hiding. This matches Indian household reality (joint + personal money, spouse autonomy).
3. **Renewals sinking-fund reserve** — monthly set-aside for insurance premiums, school fees, subscriptions, maintenance, festivals. Competitors remind/detect; almost none *reserve-plan* across existing accounts (YNAB targets do, in US/cloud). India-first renewal calendar (LIC/health/motor premiums, society maintenance, school terms) is ownable content.
4. **Vault tied to money** — policy/receipt documents linked to renewals/transactions, searchable, expiry-aware. Fold tracks insurance; nobody local-first vaults the document + reserve + ledger together.
5. **India-first, spouse-friendly** — INR/en-IN, UPI/cash/card account types, plain language (no "ledger/double-entry" jargon), capture in seconds, works offline, low-end Android friendly. Actual/Firefly/Cashew will never localise to this household.
6. **No-advice neutrality** — never sell MF/insurance/loans; the app has no opinion on where money should go, only clarity on where it is. Trust wedge vs every Indian super-app.

## 6. Anti-patterns to avoid

- **SMS inbox permission** — whole-inbox incl. OTPs, Play policy restricted (declared exception, case-by-case, removal risk), impossible on iOS, destroys the privacy story. Use paste/share-sheet parsing instead.
- **Ads / entry caps / dark-pattern paywalls** — Splitwise 4/day + ads and Money Manager ads are why users look for alternatives. Never cap core entries; never ads in a finance app.
- **Selling data / credit or investing funnels** — the axio/Moneyview/ET model. One loan offer kills Khazanix's only moat.
- **Account Aggregator / FIU complexity (for now)** — licensing or partner dependency, cloud custody of full financial graph, consent-artefact compliance, support burden. Revisit only with a partner, explicit user demand, and E2EE/local processing design; never as a growth hack.
- **Bank-login scraping / Gmail inbox access** — credential risk, policy risk, trust risk (Fold's Gmail card sync is the acceptable face; still not for Khazanix).
- **Cloud account required to start** — kills local-first promise and spouse onboarding. Account only ever for optional sync.
- **US-method import without translation** — zero-based jargon, $ pricing, Plaid assumptions. Borrow concepts, rename in household language.
- **Becoming Splitwise/INDmoney** — friend-group IOUs and live portfolio aggregation are other products; light household settle + manual net-worth snapshot only.
- **Free-forever with no sustainability** — Ivy Wallet lesson. Plan a modest paid layer (E2EE sync/hosting, encrypted backup) that never paywalls the local core or export.

---

## 7. Prioritised recommendations

### Now (next release — close table-stakes, deepen moat)
1. **Capture assist, privacy-safe:** paste/share-sheet UPI-SMS parser (on-device), bank CSV import with dedupe + rules, Money Manager/Ivy CSV import. *Rationale: #1 churn reason vs axio/Fold; import unlocks switchers.*
2. **Category budgets with pace + monthly household review** (Combined + per-member, vs last month, top movers). *Rationale: universal expectation; review is the retention ritual.*
3. **Renewal due notifications + reserve health** (under-reserved warning, "set aside ₹X more"). *Rationale: completes the differentiator; reminders are table stakes.*
4. **Encrypted auto-backup to user's own storage** (Drive/iCloud/file) + restore drill. *Rationale: prevents catastrophic data loss before sync exists.*
5. **Search/filter/tags/split transaction.** *Rationale: cheap, expected, enables reports.*

### Next (Phase 2 — household on two phones)
6. **E2EE local-first sync** (Actual pattern: optional/self-hostable server, scopes + private hiding enforced cryptographically where feasible), spouse invite, per-scope permissions. *Rationale: real household shape; Monarch/Fold Spaces prove demand; privacy-preserving sync is the ownable version.*
7. **Goals engine** reusing reserve (emergency/travel/school) + **manual net-worth snapshot** (assets/liabilities, monthly update nudge, Combined view). *Rationale: Pots/INDmoney expectations, answered locally.*
8. **Light household settle** ("paid by / for" + month-end settle suggestion inside scopes). *Rationale: absorbs Splitwise-for-couples use without IOU scope creep.*
9. **Vault expiry/search/OCR-lite** (on-device text extraction for policy numbers/dates, no cloud AI). *Rationale: deepens vault moat.*

### Later (only on evidence/demand)
10. **Optional AA-based import via partner** — read-only, user-initiated, processed locally, never stored server-side in plaintext. *Gate: FIU/partner terms, compliance cost, and proof manual+paste+CSV is insufficient.*
11. **Paid tier** — E2EE sync hosting / encrypted backup / advanced reports; local core + export always free (AGPL). Price anchor: Cashew Pro ~$12/yr and Fold Plus ₹999/yr, not YNAB $109.
12. **Widgets, Wear/WearOS quick-add, regional-language UI (Hindi first)** — after retention is proven.

**Explicit non-goals:** SMS permission, ads, loan/MF/insurance distribution, live market prices/portfolio tracking, friend-group IOUs, credit-score checks.

### Tracked work
Epic [#16](https://github.com/mdmoeenajazkhan/khazanix/issues/16) · Now stories [#17 capture assist + import](https://github.com/mdmoeenajazkhan/khazanix/issues/17), [#18 budgets + review](https://github.com/mdmoeenajazkhan/khazanix/issues/18), [#19 renewal reminders](https://github.com/mdmoeenajazkhan/khazanix/issues/19), [#20 search/tags/splits/recurring](https://github.com/mdmoeenajazkhan/khazanix/issues/20), [#21 encrypted backup](https://github.com/mdmoeenajazkhan/khazanix/issues/21) · Next stories [#22 goals + net-worth](https://github.com/mdmoeenajazkhan/khazanix/issues/22), [#23 two-phone sync](https://github.com/mdmoeenajazkhan/khazanix/issues/23) · Tasks [#24 publish analysis + PRD update](https://github.com/mdmoeenajazkhan/khazanix/issues/24), [#25 device smoke/screenshots/store-readiness](https://github.com/mdmoeenajazkhan/khazanix/issues/25). Nothing in Now/Next/Later is implemented until its issue closes; this document is analysis, not a feature claim.

---

## 8. Sources

- axio/Walnut: https://www.softforja.com/blog/best-expense-tracker-apps-india/ · https://vyaya.app/vs/axio · https://expenseincomemanager.com/compare/walnut-axio.html
- Money Manager / household India: https://www.olyv.co.in/article/best-household-budgeting-apps-india/ · https://goodlisticle.com/blog/expense-tracker-apps-india
- Fold: https://fold.money/faq · https://apps.apple.com/in/app/fold-expense-tracker-budget/id1626994334 · https://getnummo.com/compare/best-budget-apps-india-2026/
- INDmoney: https://www.indmoney.com/networth · https://novnyx.com/blog/best-personal-finance-apps-india/
- ET Money / Groww pricing: https://goodlisticle.com/blog/personal-finance-apps-india · https://www.serplark.com/blog/best-expense-tracker-apps-india/
- Jupiter/Fi: https://jupiter.money/jupiter-wallet/ · https://www.unsgsa.org/stories/jupiter-money-all-one-app-better-financial-health
- YNAB/Monarch: https://pacttogether.com/blog/monarch-vs-ynab-for-couples/ · https://www.vimabudget.com/blog/ynab-vs-monarch/ · https://scored.tools/blog/monarch-money-vs-ynab-for-couples-budgeting/
- Splitwise: https://hipposplit.com/blog/splitwise-review/ · https://www.moneycrashers.com/splitwise-review
- Actual/Firefly/Cashew: https://tryoutlayr.com/guides/best-open-source-expense-tracker-apps · https://electronicenzo.com/guides/actual-budget-vs-firefly-iii/ · https://www.opensourcetools.org/category/personal-finance/
- Ivy Wallet: https://thebrinklabs.com/compare/ivy-wallet/ · https://tidywalletapp.com/ivy-wallet-alternative
- SMS/AA policy: https://tldrmoney.in/expense-tracker-without-sms-permission · https://pouchly.in/blog/is-it-safe-to-give-expense-tracker-sms-permission · https://www.tribemoney.ai/blog/best-budgeting-apps-india/
