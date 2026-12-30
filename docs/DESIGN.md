# Design — Khazanix

**Status:** UI plan complete — UI-1, UI-2, UI-3 and UI-4 implemented
(2026-12-30). Decisions **D1 gold/emerald palette**, **D2 hide private entries
outside owner scope**, **D3 centre-+ navigation**, **D4 opt-in sample data
during onboarding** and **D5 custom charts** all decided 2026-12-30.
Device/Expo Go verification for UI-1 → UI-4 is still owed (see §6 UI-4).
**Baseline reviewed:** `main` @ `d398d3c`, version `0.1.0` (Phase 1 local-first MVP)
**Scope of this document:** UI/UX review findings, target design system, screen-by-screen
target experience, and a phased implementation plan (UI-1 → UI-4). §4 and the UI-1 scope
the UI-2, UI-3 and UI-4 scopes in §6 are implemented.
Product scope lives in [PRD.md](PRD.md); technical design in
[ARCHITECTURE.md](ARCHITECTURE.md); schema in [SCHEMA.md](SCHEMA.md); security in
[SECURITY_AND_PRIVACY.md](SECURITY_AND_PRIVACY.md).

---

## 1. Executive summary

Khazanix v0.1.0 is a coherent MVP: a consistent dark theme, a clear 5-tab structure
(Dashboard, Ledger, Renewals, Vault, Settings), and sensible primitives
(`Card`, `SectionHeader`, `Badge`, `EmptyState`). Its weakness is not polish — it is
that it currently reads as a **developer-built finance dashboard** rather than a
household product everyone in the household enjoys using daily:

- The primary job — logging a spend — takes a 10-field form, so capture friction
  threatens the habit the whole product depends on.
- The dashboard shows all-time totals with no period, balances, or trend, so it does
  not answer the questions a family opens the app with.
- Developer language (`EXPO_PUBLIC_SUPABASE_URL`, `is_deleted = 1`, `me`/`spouse`)
  leaks into Settings and confirmation dialogs.
- The visual identity is a generic navy/sky fintech palette, dark-only, with no
  brand connection to the name (Khazanix ← *khazana*, treasure).

The plan below fixes these in four phases, keeping the Phase 1 constraints from
[AGENTS.md](../AGENTS.md): Expo Go-compatible modules only, sync-ready metadata on
every row, soft delete only, INR/`en-IN` defaults, no secrets in the client.

### Review scores (baseline, assessed from source)

| Dimension | Score | One-line reason |
|---|---|---|
| Visual design | 6/10 | Consistent, but generic and dark-only |
| Information architecture | 6/10 | Clear tabs; scope toggle and Settings placement inconsistent |
| Capture flow (Quick Add) | 4/10 | 10 fields, typed dates, hidden categories |
| Dashboard usefulness | 5/10 | All-time KPIs; no period, balances, or trend |
| Accessibility | 4/10 | 11px muted text, ~28px targets, missing labels/states |
| Trust & emotional design | 5/10 | Private visibility over-promises; unencrypted backup unlabelled |

---

## 2. Design principles

1. **Capture in seconds, review in minutes.** Logging must be ≤3 taps / ≤10 seconds;
   depth lives in review screens, not in the entry form.
2. **Answer three questions on Home.** *How much is left this month? Where did it go?
   What is due next?* — in ≤5 seconds, without scrolling.
3. **Plain language for the household, internals under Advanced.** No env-var names,
   table/column names, or sync jargon outside an explicitly advanced section.
4. **Never imply protection that does not exist.** Private visibility, biometric
   lock, and backup encryption must be labelled by what they actually do today.
5. **One primary action per screen**, thumb-reachable, with visible pressed states
   and undo instead of confirmation dialogs wherever the action is reversible.
6. **Warm, calm, trustworthy.** A family finance app should feel like a well-kept
   household ledger, not a trading terminal. Colour signals meaning
   (income/expense/warning), never decoration alone.
7. **Accessible by default.** ≥44px touch targets, ≥12px essential text, labels on
   every interactive element, meaning never carried by colour alone, works with
   system font scaling and in bright light (light theme).

### Personas (from PRD, design-relevant traits)

- **Primary owner** — sets up accounts/policies, reviews monthly, manages
  backups. Tolerates density; wants totals, trends, and export.
- **Another member (any person, added by name — #34)** — logs shared/personal
  spends quickly, checks what is due, finds policy documents/helplines. Needs
  speed, plain language, large targets. Design every flow for this persona
  first; the owner loses nothing. Relationship is never assumed: an optional
  label (e.g. Amma, Flatmate) is display-only, and a person with no login yet
  is a placeholder member whose entries/budgets/goals are kept for them.

---

## 3. Review findings

Severity: **P0** blocks daily use or breaks trust · **P1** product-grade gap ·
**P2** craft/inclusivity. File references are to the baseline tree.

### P0 — Fix first

**F1. Quick Add is not quick** — `src/components/QuickAddModal.tsx`
Ten fields in one scroll (type, amount, description, account chips, category chips,
member, visibility, typed `YYYY-MM-DD` date, trip tag, notes). Amount does not
autofocus; no Indian digit grouping while typing; categories hide in a horizontal
chip strip and default to the first alphabetically, inviting miscategorisation;
validation uses blocking alerts; the date regex accepts impossible dates
(e.g. `2026-99-99`). Title is mandatory, so a 2-tap entry is impossible.

**F2. Dashboard does not answer the user's questions** — `src/screens/DashboardScreen.tsx`,
`src/utils/finance.ts`
Four equal KPI cards computed over **all** transactions (no period filter), no
account balances (despite `opening_balance` existing), no trend, category bars
without drill-down, renewal rows not tappable. Net cash flow therefore grows
forever and stops meaning "this month".

**F3. Onboarding trap** — `src/db/seedData.ts`, `src/screens/SettingsScreen.tsx`
Sample transactions/renewals/attachments clear in one tap, but seeded accounts
("HDFC Salary Bank ₹1,85,000", "ICICI Coral Card", …) carry `is_sample: 0`, so they
survive **Clear Sample Data** as fake real accounts with fake balances. There is no
first-run setup — only a sample-data banner on the dashboard.

**F4. Privacy promise the UI does not keep** — `src/utils/finance.ts` (`filterByScope`),
`src/screens/TransactionsScreen.tsx`
`visibility: 'private'` rows still appear in Combined scope and in the ledger with
only a badge; the seeded private anniversary gift is visible under the spouse
scope. Until Phase 2 RLS exists, the UI implies protection it does not provide.

### P1 — Product-grade gaps

**F5. No brand identity; thin design system** — `src/constants/theme.ts`,
`src/components/UiPrimitives.tsx`
Generic navy `#0B1120` + sky `#38BDF8`, dark-only, system font (despite `expo-font`
being a dependency), no tabular numerals for money. Only four primitives exist, so
chips, inputs, buttons, and bottom sheets are re-styled copy-paste in every screen
— the mechanism by which inconsistency will creep in.

**F6. Navigation and scope inconsistency** — `App.tsx`, screens
Quick Add is duplicated as a header button on Dashboard and Ledger instead of one
persistent primary action; Settings occupies a prime tab. The
Combined/Mine/Spouse `ScopeToggle` appears on Dashboard/Ledger/Renewals but not
Vault, breaking the mental model. Tab bar height is fixed at 62px regardless of
bottom safe-area.

**F7. Ledger density and destructive actions** — `src/screens/TransactionsScreen.tsx`
Every transaction is a full card with a badge footer and an always-visible trash
icon (accidental-delete risk). No grouping by date, no day totals, no edit/detail
view, no undo; delete goes through a confirmation alert that cites `is_deleted = 1`.

**F8. Renewals and Vault are lists, not tools** — `src/screens/RenewalsScreen.tsx`,
`src/screens/VaultScreen.tsx`
Renewals render unsorted (insertion order, not due date), ungrouped, with no
reserve-progress ("₹18,000 of ₹32,000 set aside"). Vault has no search, no
thumbnails or in-app preview, and seeded items show a filename while being
"Metadata Only" — tapping Open explains there is no file, which erodes trust.

**F9. Settings speaks developer; mixed save model** — `src/screens/SettingsScreen.tsx`
Env-var names, `expo-sqlite (WAL)`, `me`/`spouse` labels, and sync internals are
shown to the household. Profile edits need an explicit Save while currency and
default author save instantly — two save models on one screen.

**F10. Category taxonomy misses daily household life** — `src/db/seedData.ts`
Seeded categories skew Insurance/Auto/Travel. Missing for an Indian household:
Food & Dining (only *Travel* Food exists), Shopping, EMI & Loans,
Investments/SIP, Subscriptions, Education, Domestic Help, Gifts, Personal Care,
Kids. Users will dump spend into Groceries/Utilities and the breakdown — the
dashboard's main insight — becomes meaningless.

### P2 — Craft and inclusivity

**F11. Accessibility.** 11px (`fontSize.xs`) muted text is the workhorse size;
chip targets are ~28px tall (guideline 44px); many `Pressable`s lack
`accessibilityLabel`/pressed states; income vs expense is colour-only; KPI amounts
have no shrink/wrap behaviour for small screens or large font scaling.

**F12. Feedback and motion.** Success and errors use blocking `Alert`s
(`src/utils/alerts.ts`); no toasts/snackbars, haptics, skeletons, or pressed-state
feedback anywhere; loading is a bare spinner.

**F13. Platform fit.** Dark-only hurts outdoor/UPI-moment readability; web/tablet
gets a stretched phone layout (no max content width, no two-column arrangement).

**F14. Trust cues at the moment of risk.** JSON backup export does not warn that
the file is **unencrypted** when it is shared; the biometric lock screen is
functional but bare; "Local File Saved / Metadata Only" vault badges describe
storage mechanics instead of user value.

---

## 4. Target design system

### 4.1 Brand and colour

Direction: **warm ledger** — deep ink-green, warm ivory/paper, gold primary
(*khazana*), emerald income, coral expense. Light, dark, and system themes;
theme choice persisted as a device preference (never synced). All values below are
starting tokens; every text/background pair must be contrast-checked (WCAG AA,
4.5:1 body text) during UI-1 and adjusted before merge.

| Token | Dark | Light | Use |
|---|---|---|---|
| `background` | `#0C1210` | `#FAF7F0` | App background |
| `surface` | `#131B18` | `#FFFFFF` | Sheets, tab bar, inputs |
| `card` | `#18221E` | `#FFFFFF` | Cards (light: + border/shadow) |
| `cardElevated` | `#1F2B25` | `#F3EEE2` | Nested/pressed surfaces |
| `border` | `#26332D` | `#E7DFCE` | Hairlines, card borders |
| `text` | `#F5F1E6` | `#17211B` | Primary text |
| `textSecondary` | `#C9C2B2` | `#44534A` | Secondary text |
| `textMuted` | `#9AA79E` | `#6B7A6F` | Captions only, never essential data |
| `primary` | `#E3B341` | `#B7791F` | Primary actions, active states (gold) |
| `onPrimary` | `#1A1405` | `#FFFFFF` | Text/icons on `primary` |
| `income` | `#3ECF8E` | `#067647` | Income, positive, paid |
| `expense` | `#F97066` | `#D92D20` | Expense, destructive |
| `warning` | `#F5B544` | `#B54708` | Due soon, sample data, caution |
| `info` | `#2DD4BF` | `#0E7490` | Links, trip tags, informational |
| `reserve` | `#B79CFF` | `#6941C6` | Sinking fund / monthly reserve |

Each semantic colour gets a `*Soft` variant (≈14% alpha) for badge/chip fills, as
today. Category colours remain data-driven (`categories.color`); the seed palette was
re-tuned in UI-1 to warm mid-tones legible on both themes (fresh installs only —
existing databases keep their stored category colours).

**UI-1 contrast adjustments (implemented):** the light starting values for
`textMuted` (`#6B7A6F`), `primary` (`#B7791F`) and `expense` (`#D92D20`) failed WCAG
AA 4.5:1 on one or more surfaces and were darkened to `#5F6F64`, `#96600F` and
`#B42318` respectively. All text/background pairs in both themes are pinned by
`tests/designSystem.test.ts`.

### 4.2 Typography

System font first (no new font dependency in UI-1; revisit only if brand requires
it). Money always uses tabular numerals (`fontVariant: ['tabular-nums']`) via a
single `MoneyText` component so amounts align and never jitter.

| Style | Size/line | Weight | Use |
|---|---|---|---|
| `display` | 34/40 | 800 | Hero net amount |
| `title` | 24/30 | 800 | Screen titles |
| `heading` | 18/24 | 700 | Section headers, card titles |
| `body` | 15/22 | 400–600 | Default text, list rows |
| `label` | 13/18 | 600 | Form labels, KPI labels |
| `caption` | 12/16 | 500 | Meta, dates, hints (minimum essential size) |

11px is retired for essential content. All text must survive 130% system font
scaling without clipping (amounts may shrink-to-fit, never truncate silently).

### 4.3 Spacing, radius, elevation, motion

- Spacing scale stays 4/8/12/16/20/24; screen gutter 16; card padding 16;
  section gap 24. Content max-width 640 on web/tablet, centred.
- Radius: 8 (inputs/chips), 12 (rows), 16 (cards), 20 (sheets), pill.
- Elevation: borders in dark theme; border + soft shadow in light theme. No
  heavy drop shadows in dark.
- Motion: 150–250ms ease-out for sheet/segment transitions; pressed state =
  opacity/scale on every `Pressable`; success = toast + optional haptic
  (`expo-haptics` is Expo Go-compatible — confirm before adding); respect
  reduced-motion. No decorative animation.

### 4.4 Component library (target)

Extract from today's duplicated screen styles into `src/components/`:

| Component | Replaces / notes |
|---|---|
| `Screen` | Safe-area + gutter + max-width wrapper used by every tab |
| `AppHeader` | Title, subtitle, avatar (→ Settings), optional action |
| `Button` (primary/secondary/danger/ghost) | All ad-hoc `addBtn`/`saveBtn` styles; loading + disabled states |
| `Chip` / `SegmentedControl` | Filter chips, scope toggle, member/visibility pickers; ≥44px targets |
| `TextField` / `AmountField` / `DateField` | Label + inline error + hint; Indian grouping while typing; native date picker |
| `BottomSheet` | Quick Add / Add Renewal / Add Vault shells (grabber, swipe-down, keyboard-safe) |
| `ListRow` | Ledger/vault/settings rows with icon, title, meta, trailing amount/chevron |
| `MoneyText` | Tabular numerals, signed/colour rules in one place |
| `Avatar` | Member initials with stable colours (member identity everywhere) |
| `Badge` | Keep, re-tokenised |
| `EmptyState` | Icon + title + description + **CTA button** |
| `Toast` / `UndoSnackbar` | Replaces success `Alert`s; delete-with-undo |
| `Skeleton` | Loading placeholders for dashboard/ledger |
| `ProgressBar` | Category breakdown + renewal reserve progress |

Rule: screens compose components; a style used on two screens must be a component,
not a copy.

### 4.5 Content and language

| Today | Target |
|---|---|
| `Your Name (me)` / `Spouse Name (spouse)` | Your name / Add another person (optional) — names only (#34) |
| `expo-sqlite (WAL)` / `Web Preview Store` | Stored on this device |
| `EXPO_PUBLIC_SUPABASE_URL: unset` | Family sync: not set up yet (details under Advanced) |
| `Soft-delete transaction? … (is_deleted = 1)` | Delete this entry? (Undo available) |
| `Metadata Only` / `Local File Saved` | No file attached / Saved on this device |
| `Sinking fund / month` | Set aside each month for annual bills |
| `Reserve ₹2,000/mo` | Set aside ₹2,000/mo |

Amounts: Indian grouping (`₹1,45,000`), no paise unless non-zero, `+`/`−` signs
plus colour (never colour alone). Dates: `28 Dec 2026`, relative where helpful
(`Due in 6 days`, `Yesterday`).

---

## 5. Target experience by screen

### 5.1 Navigation and scope

```
[ Home ] [ Ledger ] [  +  ] [ Renewals ] [ Vault ]     avatar (top-right) → Settings
```

- Centre **+** opens Quick Add from anywhere (long-press: Add Renewal / Add to Vault).
- Settings leaves the tab bar; reached via household avatar in `AppHeader`.
- Scope (Combined / each member, with avatars) sits in the Home header and is
  reflected — same control, same place — on Ledger and Renewals. Vault shows
  owner avatar per item instead of a scope filter.
- Tab bar respects bottom safe-area; badges only for overdue renewals.

### 5.2 Onboarding (first run)

Three steps, skippable, sample data offered explicitly rather than pre-loaded
silently: (1) household + member names, (2) real accounts with opening balances
(or "start with sample data" — clearly labelled, one-tap removable **including**
its accounts), (3) biometric lock + backup reminder. Empty states thereafter
carry a CTA into the relevant add flow.

### 5.3 Home (Dashboard)

```
Header: household name · scope avatars · settings avatar
Period: [This month ▾]  (This month / Last month / This FY / Custom)
Hero card: Net this month ₹38,450   Income +₹2,33,000 · Spent −₹1,94,550
           Set aside for annual bills ₹7,633/mo
Accounts strip: HDFC Salary ₹1,62,300 · ICICI Card −₹24,150 · GPay UPI ₹8,420 · Cash ₹2,300
Insight line: "Travel is 21% of spend this month — Goa Trip 2026 ₹40,150"
Where it went: donut + top categories (tap → Ledger filtered)
Due next: renewals ≤60 days, tappable → Renewal detail, overdue first
Recent activity: last 5 entries, tap → detail
```

Metrics become period-scoped (`computeDashboardMetrics` gains a range parameter);
account balance = `opening_balance + Σ income − Σ expense` per account, with
credit-card balances shown as amount owed.

### 5.4 Quick Add (capture)

Amount-first bottom sheet: type segmented control (Expense default), large amount
field autofocused with `₹` and live Indian grouping, description with recent-title
suggestions, **category icon grid** (recent/frequent first, then grouped),
account + member + visibility as compact selectors with smart defaults
(last used account, active member, shared). Date (picker, default today), trip
tag, and notes collapse under **More details**. Save is sticky above the keyboard;
validation is inline; success = toast with **Undo**, sheet closes. Title becomes
optional (falls back to category name) to allow true 2-tap entry.

### 5.5 Ledger

Compact rows grouped by date (`Today`, `Yesterday`, `28 Dec`) with day net totals;
category icon, title, account/member meta, signed amount. Tap → detail/edit sheet
(reuses Quick Add form); swipe → Edit / Delete; delete shows Undo snackbar (soft
delete underneath, unchanged). Search stays; type/trip/category/account filters
collapse behind one Filter button with active-filter pills. Sticky summary of the
filtered set (count + net) remains.

### 5.6 Renewals

Sorted by due date and grouped **Overdue / Due in 30 days / Later**. Summary card
keeps monthly reserve + annualised total in plain language. Each card adds a
reserve-progress bar (months elapsed in cycle × monthly reserve vs amount),
provider/policy, auto-debit badge, and actions: Mark as Paid (existing flow,
re-skinned), Edit, Delete-with-undo. Add/Edit form uses the shared sheet +
`DateField`; frequency selector shows the computed "set aside ₹X/mo" live.

### 5.7 Vault

Grid/list toggle; image thumbnails for photos, typed icons for PDFs/notes; search
by title/provider/policy number; filter chips retained. Detail view: preview
(image) or Open/Share (PDF), linked renewal/transaction, provider, policy number,
notes, owner avatar, visibility. Items without a file say "No file attached" with
an **Attach** action instead of a dead-end info alert.

### 5.8 Settings

Grouped, plain language, one save model (instant apply with toast, except profile
names which keep explicit Save):
**Household** (names, avatars, default author, currency) ·
**Appearance** (theme: System/Light/Dark) ·
**Security** (biometric lock, private-entries behaviour) ·
**Backup & Export** (JSON/CSV export with unencrypted-file warning, import) ·
**Sample Data** (load/clear, only when relevant) ·
**Advanced** (family-sync readiness, storage details, app/schema version).

### 5.9 Lock screen and system states

Lock screen: household name, member avatars, unlock button, biometric label from
the device; no financial data visible. Loading = skeletons; errors = inline
banner with retry (database error screen keeps its plain explanation + support
detail under "Details"). Every empty state has an icon and a CTA.

### 5.10 Privacy and trust behaviour (UI contract)

- Private entries: hidden outside the owner's scope **on this device today**
  (decision D2, implemented UI-3), badged for the owner, and described in
  Settings → Private entries. Semantics: Combined hides **both** members'
  private entries; a member's scope shows only their own entries incl.
  private; every aggregate (Home metrics/breakdown/insight/cash-flow/recent,
  account balances, ledger summary, overdue badge, Renewals, Vault) uses the
  same filter, so private amounts never move a total shown outside the
  owner's scope. Balances are labelled per scope on Home. Backups/CSV still
  include private entries (owner's own export; warned as unencrypted).
  This is view filtering on a shared device, not access control: anyone who
  can unlock the app can switch to the owner's view until sync/RLS lands.
- Backup export: warn at share time — "This backup file is not encrypted. Store it
  somewhere private." Encrypted backup remains Phase 3 (PRD).
- Sample data is always visibly sample (banner + badge) until cleared.

### 5.11 Category taxonomy (seed additions)

Implemented UI-3: root categories **Food & Dining** (Dining Out, Food
Delivery children; **Groceries stays under Home & Living** so existing entries
keep their category), **Shopping**, **EMI & Loans**, **Investments** (SIP /
Mutual Funds, PPF / EPF, Stocks), **Subscriptions**, **Education**,
**Domestic Help**, **Gifts & Occasions**, **Personal Care**, **Kids & Family**
— stable UUIDs, `is_sample: 0`. Existing installs gain them via an
idempotent catalog merge on launch (SQLite `INSERT OR IGNORE`, web
`mergeBaseCategories`); user rows are never overwritten. Mirrored in
`docs/SCHEMA.md`.

---

## 6. Phased implementation plan

Phases are independently shippable and ordered so each de-risks the next. Every
phase: update this file's status, `CHANGELOG.md`, and any doc whose claims change;
run `npm run typecheck`, `npm run lint`, `npm run test`, `npm run doctor`; verify
in Expo Go on Android + iOS (or state plainly what was not verified). No phase
adds a library requiring custom native code (Expo Go constraint, AGENTS.md).

### UI-1 — Design system foundation (no behaviour change)

**Goal:** Every screen rebuilt on tokens + components; light/dark/system themes;
plain-language pass. Fixes F5, F9 (language), F11 (targets/labels), F12 (toasts),
F13 (theme), F14 (backup warning copy).
**Scope:** theme tokens (§4.1–4.3) with contrast check; component library (§4.4);
migrate all 5 screens + 3 sheets onto components; delete duplicated styles;
theme preference in device prefs + Settings → Appearance; replace success alerts
with toasts; ≥44px targets and accessibility labels throughout; content table
(§4.5) applied.
**Out of scope:** navigation change, dashboard metrics, new features.
**Files:** `src/constants/theme.ts` (+ theme context), `src/components/*`,
all `src/screens/*`, `App.tsx`, `src/types/domain.ts` (device prefs),
both repositories (pref persistence), `docs/DESIGN.md`, `CHANGELOG.md`.
**Acceptance (UI-1 implementation, 2026-12-30):**
- [x] Light, dark, and system themes on every screen (tokens + `ThemeProvider`);
      choice persisted as a device preference in both repositories. *Restart
      persistence and on-device rendering not yet verified — no device run.*
- [x] No screen defines its own chip/input/button/sheet styles (grep-verified;
      shared library in `src/components/`).
- [x] Interactive elements ≥44px with labels/selected/pressed states in the
      component library; essential text ≥12px.
- [x] No developer strings outside Settings → Advanced (grep-verified).
- [x] Typecheck/lint/tests/doctor pass (see CHANGELOG). **Expo Go smoke on
      Android + iOS NOT yet done** — still required before calling UI-1 verified
      on device.

**UI-1 implementation notes:** no new dependencies were added. `DateField` is a
validated text field (real calendar dates enforced inline) because a native picker
needs `@react-native-community/datetimepicker`; haptics and swipe-to-dismiss are
likewise deferred rather than adding modules in this phase. Success alerts became
toasts; delete confirmations remain alerts (undo arrives in UI-3).

### UI-2 — Navigation + Home that answers questions

**Goal:** Centre-+ navigation, Settings via avatar, period-scoped Home with hero,
balances, charts, insight, tappable renewals. Fixes F2, F6, F13 (web max-width).
**Scope:** tab restructure (§5.1); period selector + range-aware
`computeDashboardMetrics` with unit tests; account balances; category donut +
6-month cash-flow bars (custom SVG/views — no heavy chart dependency without a
decision); insight line (top category / trip); recent activity; renewal rows →
detail; skeleton loading.
**Out of scope:** budgets/goals (PRD Phase 3), sync.
**Files:** `App.tsx`, `src/screens/DashboardScreen.tsx`, `src/utils/finance.ts`,
`tests/finance.test.ts`, components, docs/CHANGELOG.
**Acceptance (UI-2 implementation, 2026-12-30):**
- [x] Home answers left/where/due for the selected period: net hero with
      income/spent/set-aside, insight line, account balances, category donut +
      top-5 (tap → Ledger filtered), 6-month cash-flow bars, due-next renewals
      (tappable → detail with Mark as Paid), recent activity (tap → read-only
      detail). *Without-scrolling on a standard phone viewport not yet verified
      — no device run.*
- [x] Period change (This month / Last month / This FY Apr–Mar / Custom with
      real-date validation) recomputes hero, breakdown, and insight; unit tests
      cover FY boundary (31 Mar / 1 Apr), month-end/leap, custom, empty period.
- [x] Balances reconcile: opening + income − expense per account over the full
      ledger, credit card shown as amount owed; unit-tested.
- [x] Quick Add reachable in one tap from every tab (centre-+); long-press
      offers Add Renewal / Add to Vault opening the existing sheets. Settings
      behind the household avatar in every tab header, with back navigation.
      Overdue-renewal badge on the Renewals tab. Tab bar respects bottom
      safe-area. Scope control with avatars consistent on Home/Ledger/Renewals;
      Vault shows owner avatar per item instead of a scope filter.

**UI-2 implementation notes:** no new dependencies. Charts are custom plain
Views (decision D5): the donut is a dotted ring coloured by category share
with centre total + exact legend values, cash-flow is paired income/spent
bars. `react-native-svg` was not added. Device/Expo Go rendering, long-press
behaviour, chart visuals and font scaling remain unverified.

### UI-3 — Capture + Ledger (the daily habit)

**Goal:** ≤10-second capture; grouped, editable ledger with undo; expanded
categories. Fixes F1, F7, F10; enables edit flows the repository lacks today.
**Scope:** Quick Add redesign (§5.4) incl. `AmountField`, category grid,
`DateField`, inline validation, optional title; repository `updateTransaction`
(+ web parity) and edit sheet; ledger grouping/day totals/swipe/undo/filter
sheet; seed category additions (§5.11) with stable IDs; private-entry hiding per
D2 (F4) if not already shipped as a hotfix.
**Out of scope:** split transactions, recurring transactions, statement import.
**Files:** `src/components/QuickAddModal.tsx` (→ sheet), `TransactionsScreen.tsx`,
`src/db/repository.ts` + both implementations, `src/db/seedData.ts`,
`src/utils/finance.ts`, tests, docs/CHANGELOG.
**Acceptance (UI-3 implemented 2026-12-30):**
- [ ] Timed test: log a UPI expense in ≤3 taps / ≤10s from Home.
      *Flow is structured amount → category → Save with smart defaults;
      timed device test still owed (no Expo Go run yet).*
- [x] Edit preserves UUID/`created_by`, refreshes `updated_at`; delete + undo
      restores the row; both covered by tests where logic is pure.
      *`applyTransactionUpdate`/`applyTransactionRestore` unit-tested;
      repository parity SQLite + web. Undo on create (soft delete), edit
      (revert), and ledger delete (restore).*
- [x] Invalid dates/amounts are impossible or inline-flagged, never alert-only.
- [x] New categories appear for existing installs without duplicating on re-seed.
      *Idempotent merge unit-tested; SQLite insert-or-ignore on launch.*
- [x] Private entries hidden outside owner scope everywhere (D2/F4),
      incl. Combined hiding both members' private entries and balances.
      *Visibility matrix + metrics/balances unit-tested.*
- Swipe actions deferred: no gesture library installed; long-press menu +
  detail Edit/Delete instead (no new native dependency).

### UI-4 — Renewals, Vault, Settings, onboarding

**Goal:** Renewals/Vault as tools; grouped Settings; first-run setup; sample-data
trap closed. Fixes F3, F8, F9 (structure), F14.
**Scope:** renewals sort/group/progress + edit (`updateRenewal`); vault
search/thumbnails/detail/attach-later (`updateAttachment` for file attach);
Settings regroup (§5.8); onboarding (§5.2); sample accounts become
`is_sample: 1` and clear with sample data (with a migration note for existing
installs); lock-screen refresh; accessibility sweep (font scaling 130%, screen
reader pass on primary flows).
**Out of scope:** notifications, encrypted backup, Supabase sync (PRD Phase 2/3).
**Files:** `RenewalsScreen.tsx`, `VaultScreen.tsx`, `SettingsScreen.tsx`,
`App.tsx` (onboarding gate, lock), repositories, `seedData.ts`, tests, docs.
**Acceptance:**
- [x] Fresh install: onboarding → real accounts, or sample mode clearly labelled
      and fully removable (accounts included). *Sample accounts are
      `is_sample = 1`; Clear Sample Data purges them unless a user record
      references them. Existing installs are marked onboarded, never forced
      through setup; unflagged seed accounts are reflagged only on exact seed
      identity with no user references (`src/utils/onboarding.ts`, unit-tested).
      Onboarding flow itself not yet device-verified.*
- [x] Renewals always due-date ordered; progress math unit-tested.
      *Grouped Overdue / Due in 30 days / Later with reserve-progress bars;
      grouping boundaries + progress math in `tests/ui4.test.ts`.*
- [x] Vault item without a file offers Attach; with a file shows preview/open.
      *Search, grid/list, photo thumbnails + in-app preview, PDF Open/Share,
      Attach via existing pickers. Picker/preview not yet device-verified.*
- [ ] Member-persona task test passes: log spend, find next renewal, open policy.
      *Not yet run — device task test still owed, together with the UI-1 → UI-4
      Expo Go smoke, 130% font scaling and a screen-reader pass.*

### Suggested sequencing note

F4 (private visibility) and F3 (sample accounts) are trust bugs; if UI-1 slips,
ship them first as small fixes ahead of the phases.

---

## 7. Decisions needed from the owner

| # | Decision | Recommendation |
|---|---|---|
| D1 | Brand palette: warm gold/emerald (§4.1) vs keep navy/sky | **Decided 2026-12-30: gold/emerald** (implemented in UI-1) |
| D2 | Private entries on a shared device today: hide outside owner scope, or label-only until sync | **Decided 2026-12-30: hide now** (Combined hides both members' private entries; balances follow the same filter); labelled honestly in Settings |
| D3 | Navigation: centre-+ with Settings behind avatar vs keep 5 tabs | **Decided 2026-12-30: centre-+** (implemented in UI-2) |
| D4 | Sample data: opt-in during onboarding vs pre-loaded with banner | **Decided 2026-12-30: opt-in** (implemented in UI-4; fresh installs start empty, sample mode bannered + one-tap removable incl. accounts) |
| D5 | Charts: custom SVG/views vs adding a chart library | **Decided 2026-12-30: custom views** (implemented in UI-2, no dependency) |

## 8. Success measures

No analytics are collected (local-first privacy stance); measure by task tests
with both household members before/after each phase:

- Time + taps to log a typical UPI expense (target ≤10s / ≤3 taps).
- Time to answer "how much is left this month / what is due next" from Home (≤5s).
- A non-owner member can complete log-spend, find-renewal, open-policy unaided.
- Zero developer strings visible outside Advanced; zero essential text <12px.

## 9. Risks and constraints

- **Expo Go ceiling:** date picker, haptics, SVG, and gesture/swipe libraries must
  each be confirmed Expo Go-compatible for SDK 58 before adoption; otherwise use
  built-in components. Swipe actions may need `react-native-gesture-handler` —
  verify, or fall back to long-press menus.
- **Existing installs:** theme pref, new categories, and sample-account flag
  changes must migrate without data loss; seed additions use stable UUIDs and
  idempotent inserts, consistent with `seedData.ts` today.
- **Sync contract:** UI work must not break sync metadata invariants
  (AGENTS.md); edits refresh `updated_at`, deletes stay soft.
- **Scope creep:** budgets, goals, notifications, statement import, and Supabase
  sync stay in their PRD phases; this plan is presentation and interaction only,
  plus the minimal repository update methods the UI needs.
