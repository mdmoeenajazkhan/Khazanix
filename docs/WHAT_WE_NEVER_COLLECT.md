# What Khazanix Never Collects

Plain-language privacy promise for Khazanix, the local-first household finance app. This page describes the current app (v0.2.0 + Unreleased members, capture/import, reminders, budgets, ledger and encrypted backup). If a future feature changes any line below, this page and the in-app copy must change in the same release.

## Never collected
- **No account required.** Khazanix works fully offline on your device. There is no sign-up, email, or phone number to start.
- **No SMS inbox access.** Khazanix never asks to read your messages. Bank/UPI alerts stay in your messaging app. If you paste one message into Quick Add yourself, it is read on this device only to pre-fill that entry; OTP and failed-transaction messages are refused.
- **No bank, card, UPI, email, or broker login.** Khazanix never asks for those credentials and never scrapes those accounts.
- **No ads, no ad trackers, no analytics SDKs** selling or profiling your spending.
- **No loan, mutual-fund, insurance, or credit-card offers.** Khazanix has no lending or investing funnel and gives no financial advice.
- **No sale or sharing of your financial data.** There is no server copy of your ledger in the current app to sell or leak.

## Where your data lives
- Transactions, accounts, renewals, members, and vault metadata live in SQLite on your phone (the web demo uses that browser's `localStorage` only and is not synced with phones).
- Private entries are hidden outside their creator's view on the shared device, including in Combined view. This is view filtering on one device, not account security: anyone who can unlock the app/device as that member can see that member's entries. Use the biometric app lock.
- Backups and CSV exports include private entries. Use **Export encrypted backup**: it is protected by a password only you know (AES-256-GCM + scrypt), the password is never stored, and Khazanix cannot recover it. The plain unencrypted export is still available with a warning — anyone with that file can read it. Vault document files are not inside backups, only their details.

## What leaves the device, only when you choose
- A backup or CSV file you export and share yourself. There is no automatic cloud backup; Settings only reminds you when your last export is over 30 days old.
- CSV files you pick for import are read on this device only; imported rows follow the same private/shared rules as manual entries.
- A vault document you open/share through the system share sheet.
- Renewal reminders, if you turn them on, are scheduled **on this phone only** — there is no push server and no notification token. Private renewals never show their name or amount in a reminder.
- Nothing else in the current app. Future optional sync/invites (issues #23, `INVITES_PLAN.md` M2/M3) must be opt-in, keep local-only mode first-class, and update this page before release.

## Verify it yourself
Khazanix is AGPL-3.0 open source: read the code, export everything (JSON + CSV), and delete the app to delete the local database. See [SECURITY_AND_PRIVACY.md](SECURITY_AND_PRIVACY.md) for the threat model and [COMPETITIVE_ANALYSIS.md](COMPETITIVE_ANALYSIS.md) for why this promise is the product position.
