# Invite Members — Audit & Phased Plan

**Status:** **M1 implemented** (N-member local model, schema v2). No invite,
account, or multi-device membership exists yet — members share one device
until M2 (auth/sync) and M3 (invites).
**User story:** "As a Primary user I should be able to add or invite members
via invite."
**Date:** 2026-12-30 · **Baseline:** v0.2.0 (fixed two-member, local-only)

At audit time (v0.2.0) Khazanix was a **fixed two-person, single-device**
app; §1 records that baseline. M1 has since generalised the member model
locally. A real invite
(another person, on their own phone, accepting and seeing shared data) is
inseparable from Phase 2 Supabase auth + sync — there is no identity, no
server, and no way for a second device to receive anything. The work
therefore splits into (1) generalising the member model locally, which can
ship without any account, and (2) auth/invite/sync on Supabase.

Related: [PRD](PRD.md) · [ARCHITECTURE](ARCHITECTURE.md) ·
[SCHEMA](SCHEMA.md) · [SECURITY_AND_PRIVACY](SECURITY_AND_PRIVACY.md) ·
[DESIGN](DESIGN.md) · [COMPETITIVE_MEMBERS](COMPETITIVE_MEMBERS.md)

**Workspace generalisation (Epic #33, 2026-12-30):** the members/groups
competitive analysis recommends generalising the single household into
**Workspaces** (household/group/company, same engine; relationship =
optional free-text label, display-only). This plan's M2–M3 then apply per
workspace: story #37 extends invites from one household to any workspace
(invite carries workspace + pre-assigned role, placeholder profile claimed
on accept). Nothing here is implemented beyond M1, and owner decisions
**D-1, D-3, D-5, D-6 and E2EE vs RLS remain open** — recommendations were
presented 2026-12-30 but not decided; do not treat them as settled.

---

## 1. Current state (evidence)

### 1.1 Member model is hard-coded to exactly two people

- `src/types/domain.ts` — `MemberKey = 'me' | 'spouse'`;
  `FilterScope = 'combined' | 'me' | 'spouse'`. Every record's
  `created_by: MemberKey`.
- `src/db/schema.ts` (migration v1, the only migration) — **every one of
  the 7 tables** has `created_by TEXT CHECK (created_by IN ('me','spouse'))`;
  `household_members.member_key` has the same CHECK,
  `UNIQUE(household_id, member_key)`, and
  `role CHECK (role IN ('owner','partner'))` default `'partner'`. No
  `auth_user_id`, email, phone, status, or invited/joined fields locally.
- Seed (`src/db/seedData.ts`) always creates exactly two members with stable
  IDs (owner + partner), names editable. There is no add/remove member
  anywhere.
- ~70 literal `'me'/'spouse'` references across 10 files (QuickAddModal,
  ScopeToggle, AppDataContext, repository, both repositories,
  SettingsScreen, domain, finance, sync).

### 1.2 Where "2" is assumed in UX

- `ScopeToggle` — fixed 3 segments: Combined / me / spouse (avatars). No
  room for a 3rd+ member as designed.
- Settings → Household: two name fields, two avatars, "active member"
  segmented control with 2 options. `active_member_key` is a device
  preference — "who is holding this phone", not an identity.
- Onboarding step 1: two name fields (you + spouse).
- Quick Add: "Added by" segmented control hard-coded to the two members;
  default creator = scope member or `active_member_key`.
- Avatar colour: binary gold/teal logic keyed on member.
- Lock screen maps over `members` (already dynamic — the one place that is).

### 1.3 Repository / context surface

- `KhazanixRepository` has only `updateMemberName(memberKey, name)` for
  members — no create/remove/invite. Both SQLite and web (`localStorage`)
  implementations must stay in parity.
- `AppDataContext`: `members`, `getMemberLabel(key)`, `updateMemberName`,
  `scope/setScope`. Scope is session state, not persisted per member.

### 1.4 Privacy model today (D2)

Private records are visible **only** in their creator's scope; Combined
hides everyone's private; another member's scope hides them. Applied at
every surface. This is **view filtering on a shared device, not access
control** — Settings says so; backups/CSV include private rows, unencrypted.
Generalising to N members: the rule itself generalises cleanly
(`scope === created_by`), but "Combined" semantics and scope UI need
redesign (§4, decision D-7).

### 1.5 Supabase draft (design-only, nothing wired)

- `supabase/migrations/001_init.sql` mirrors the local schema **including
  the `('me','spouse')` CHECKs**, plus `households.owner_user_id` and
  `household_members.auth_user_id` (both FK `auth.users`), RLS enabled on
  all tables, helpers `is_household_member()` / `current_member_key()`,
  policies: members read shared + own private; insert only with own
  `created_by`; members insert only by household owner; member update
  self-or-owner.
- No Supabase client, auth, invite table, sync engine, or env wiring in the
  app (Settings shows an env-readiness readout only). PRD Phase 2 = delta
  sync + LWW + RLS. `src/utils/sync.ts` has LWW + backup validation only.
- Draft gaps for invites: no `household_invites` table;
  `current_member_key` returns the 2-value key (breaks at member 3); owner
  is a single `owner_user_id` (no transfer, no co-admin); insert policy lets
  any member write shared rows and update others' shared rows (no viewer
  role); no delete policies (soft-delete via update — intentional);
  attachments `storage_path` placeholder, no Storage bucket policies.

### 1.6 Identity today

None. No accounts, no email/phone; biometric lock is device-local.
"Primary user" in the story maps to the seeded `owner` role / `me` key, but
nothing enforces it — anyone holding the unlocked phone can switch active
member and rename both people.

---

## 2. Gap analysis

| Capability | Today | Needed for invite |
|---|---|---|
| Identity | none; device pref `active_member_key` | Supabase Auth account per person (method: D-1) |
| Primary/owner | seeded `role='owner'`, unenforced | Enforced: only owner/admin can invite, remove, change roles; ownership transfer |
| Member identity in data | `created_by ∈ {me,spouse}` CHECK everywhere | `created_by` = member UUID; migrate existing rows me→owner member id, spouse→partner member id |
| Invite artefact | none | Tokenised link/code: hashed at rest, expiry, single-use, revocable, role-scoped, optional email binding |
| Accept flow | none | Deep link + web fallback, sign-in, preview household, accept/decline, join as pending→active |
| Roles | owner/partner (labels only) | Decide set (D-2) with RLS-enforced permissions |
| Removal/leave | none | Remove member (RLS revokes immediately), leave household, retention rule for their records (keep, attributed, private rows inaccessible) |
| Private visibility | client filter | Server RLS (draft already shapes this) + client filter retained for local cache |
| Sync | none (backup LWW only) | Prerequisite: push/pull delta, offline queue, LWW conflicts, attachment storage |
| Scope UX | 3 fixed segments | Combined + per-member filter that scales (chips/scrollable, or person picker) |
| Abuse controls | n/a | Invite rate limits, max pending invites, max members, token entropy, audit log |

**Key dependency:** invite acceptance without sync delivers nothing — the
invitee joins a household whose data lives on the inviter's phone. So
"invite" as a user-facing feature must land with (or after) auth + sync, or
be explicitly framed as local-only member profiles.

---

## 3. Options

### A. Local members only (no invite acceptance)

Generalise to N local member profiles on one device: add/rename/remove
members, dynamic scope, per-member colours. "Invite" = share-sheet message
telling family to install (no joining).

- ✅ Ships with zero backend/account; fixes the 2-person ceiling for
  joint-family households sharing one phone/tablet.
- ❌ Does not satisfy the story as written — no one actually joins; spouse
  on own phone still impossible. Risk of implying sync that doesn't exist.

### B. Full Phase 2 first (auth + sync + invite together)

Build Supabase auth, sync engine, RLS, and invites in one programme.

- ✅ The real feature, once.
- ❌ Largest, riskiest chunk; nothing shippable until all of it works;
  member-model generalisation buried inside it; needs the owner's Supabase
  project + secrets decisions up front.

### C. Invite-ready local first, then invite + sync (recommended)

Phase M1 generalises the member model locally (UUID member ids, N members,
roles enforced in UI, dynamic scope) with migrations that map cleanly to
the server. M2 adds Supabase auth + household linking. M3 adds invites on
top of sync. Each phase shippable and independently verifiable; M1 is
exactly Option A but designed as the foundation, not a dead end.

- ✅ De-risks the schema migration (the hardest irreversible part) before
  any server exists; value at each step.
- ❌ "Invite" only becomes real in M3 — must be communicated honestly in
  UI/docs until then.

**Recommendation: C.** It matches how UI-1→UI-4 shipped, and the local
migration (dropping `me/spouse` CHECKs) is needed under every option.

---

## 4. Phased plan (Option C)

### Phase M1 — N-member local model (no backend) · Size: M · ✅ Implemented

*Ships without a Supabase account.*

- **Schema (SQLite migration v2 + web parity):** rebuild tables dropping
  the `created_by/member_key IN ('me','spouse')` CHECKs (SQLite
  table-rebuild pattern, FK-safe, transactional, `PRAGMA user_version`
  1→2); `created_by` becomes member UUID; `household_members` gains
  `status` (`active|removed`), `color`, `joined_at`,
  `auth_user_id NULL` (future link), role CHECK widened to the decided set
  (D-2). Data migration: `me`→seeded owner member id, `spouse`→partner
  member id, across all 7 tables + device pref
  `active_member_key`→`active_member_id`. Backup format: bump
  `schema_version`; importer accepts v1 backups (maps me/spouse) and v2.
- **Types/repo:** `MemberKey`→`MemberId = string`;
  `FilterScope = 'combined' | MemberId`; repository gains
  `addMember(name, role)`, `updateMember(id, patch)`, `removeMember(id)`
  (soft-delete; block removing last owner; a removed member's records stay
  attributed), `updateMemberName` by id. Both repositories + tests.
- **UI:** Settings → **Members**: list with avatar/colour/role, Add member
  sheet (name, role), rename, remove (Undo where safe), set active member.
  ScopeToggle → Combined + scrollable member chips (cap visible, overflow
  picker). Quick Add "Added by" → member picker. Onboarding: your name +
  optional "add family members" (skip-friendly; spouse no longer assumed).
  Avatar colour from member `color` (palette assignment, AA-checked). Lock
  screen already dynamic.
- **Privacy:** D2 rule unchanged, now N-way; Combined still hides all
  private (pending D-7 confirmation). Settings copy updated ("each
  person's private entries…").
- **Tests:** migration v1→v2 on fixture DB (counts, attribution
  preserved), scope visibility N-member matrix, remove-member rules,
  backup v1 import, repo parity. Existing tests adapted, not weakened.
- **Docs:** SCHEMA, DESIGN (scope/members), PRD, CHANGELOG, ADR-002
  (member identity = UUID; me/spouse retired).

**Acceptance (M1):** existing v0.2.0 install upgrades with all
data/attribution intact and no forced onboarding; owner can add a third
member locally and scope/filter/attribute entries to them; private entries
stay hidden outside their owner's scope at every surface; local-only use
still works fully offline with no account.

**M1 as shipped:** schema v2 table-rebuild migration (FK-off transaction,
`me`→owner UUID / `spouse`→second-member UUID, `partner`→`member`,
`status`/`color`/`joined_at`/`auth_user_id` columns), web `localStorage`
and v1-backup migration via `src/utils/members.ts`, backup schema v2,
Settings → Members (add/rename/role/remove/set-active, owner/admin gated),
viewer read-only gating in UI + repository author guard, dynamic
Combined + per-member scopes, onboarding owner + optional second member,
per-member avatar colours, ADR-002. Decisions D-2/D-4/D-7 decided by the
owner 2026-12-30 (see §6). Device/Expo Go verification still owed.

### Phase M2 — Accounts + household linking (Supabase foundation) · Size: L

*Needs the owner's Supabase project (D-5).*

- Supabase project, Auth (method per D-1), `@supabase/supabase-js` +
  secure session storage (Expo SecureStore; web `localStorage` caveat),
  env config (public URL + anon key only in client; service-role key never
  in the app or repo).
- Server schema v2: rewrite the draft migration — UUID `created_by` FK to
  `household_members(id)`, roles, `auth_user_id` unique per household, RLS
  per role (viewer read-only shared; member writes own + shared; admin
  manages members; owner all + transfer), private-row isolation retained,
  Storage bucket + policies for attachments.
- "Enable sync" flow: primary signs in → creates/links household → uploads
  local snapshot (idempotent upsert by UUID) → member rows linked to auth
  user. Sync engine: delta push/pull by `updated_at`, offline queue, LWW
  merge (reuse `src/utils/sync.ts`), sync status UI, sign-out keeps local
  data (D-6).
- Tests: RLS policy tests (SQL/pgTAP or scripted two-user scenarios), sync
  merge/conflict unit tests, upload idempotency.
- Docs: ARCHITECTURE, SECURITY_AND_PRIVACY (threat-model update), ADR-003
  (auth + sync), Supabase setup runbook.

**Acceptance (M2):** primary can sign in, enable sync, and see the same
household on a second signed-in device; private rows are inaccessible to
other members at the RLS level (verified by policy tests, not just client
filtering); offline edits queue and merge by LWW on reconnect.

### Phase M3 — Invites · Size: M

- **Schema:** `household_invites` (id, household_id, invited_by member,
  role, `token_hash` SHA-256, optional `email`, `expires_at`,
  `accepted_by/at`, `revoked_at`, `created_at`); RLS: only owner/admin
  create/list/revoke; accept via SECURITY DEFINER RPC `accept_invite(token)`
  validating hash + expiry + single-use + household capacity, creating /
  linking the member row atomically. Rate-limit creation (e.g. ≤10
  pending/household, ≤20/day) in RPC/policy.
- **Flow:** Settings → Members → **Invite member** → choose role (+
  optional email) → share sheet with link
  `https://khazanix.mmak-oss.workers.dev/invite/<token>` (web landing → app
  deep link `khazanix://invite/<token>`, `app.json` scheme) and/or 8-char
  code fallback (D-1). Invitee: open link → sign in/up → preview (household
  name, inviter, role, what they'll see — shared only, never others'
  private) → Accept/Decline → sync pulls the household. Pending invites
  list with revoke; expiry default 7 days (D-3).
- **Removal/leave:** local lifecycle shipped in Unreleased (#40: inactive/leave/remove/bring-back/ownership transfer, retention copy, audit events, schema/backup v10); with sync, owner/admin removes a member (RLS cuts access
  immediately; their private rows stay server-side inaccessible, shared
  rows remain attributed); a member can leave; the owner must transfer
  before leaving. A removed member's device keeps its stale local copy —
  copy must say so honestly (it cannot be remotely wiped).
- **Tests:** token lifecycle (expired/revoked/reused/wrong-email), RPC
  permission matrix, accept-as-existing-member, capacity limit, deep-link
  parsing.
- **Docs:** PRD story closure, SECURITY_AND_PRIVACY (token handling),
  DESIGN invite screens, CHANGELOG.

**Acceptance (M3):** see §6 — the story is complete here.

### Phase M4 — Hardening / polish · Size: S–M

Audit log (invite created/accepted/revoked, member removed, role changed),
invite email sending (Supabase Auth email or provider — D-1), notifications
on join, member avatars/photos, per-member budgets later. Branch protection
+ RLS tests in CI.

**Acceptance (M4):** invite/member events are auditable by owner/admin;
abuse limits verified under test.

---

## 5. Security

- Invite tokens: high-entropy, stored only as SHA-256 hashes, single-use,
  expiring, revocable, role-scoped, optionally bound to an email; accept
  only through a SECURITY DEFINER RPC that validates atomically.
- RLS is the enforcement layer for roles and private-row isolation; client
  scope filtering is UX, not security.
- Service-role key never ships in the app or repo; client holds only the
  public Supabase URL + anon key.
- Forwarded-link leakage is mitigated by expiry, single-use, optional
  email binding, and revoke — not eliminated; preview copy must not expose
  household financial data before acceptance.
- Backups/CSV include private entries and are unencrypted until encrypted
  backup ships; invites widen the audience, so copy must stay honest.
- Removal revokes server access immediately but cannot wipe a removed
  member's local copy; state this in UI and docs.

---

## 6. Owner decisions

D-2, D-4 and D-7 were **decided by the owner on 2026-12-30** (accepting the
recommendations) and are implemented in M1. The rest remain open for the
phase that needs them.

| # | Decision | Recommendation | Needed by |
|---|---|---|---|
| D-1 | Invite channel + auth method: share link/code vs email invite; email OTP/magic link vs Google OAuth vs phone OTP | Link + code (WhatsApp-friendly, no email infra); email magic-link/OTP auth | M2 (auth), M3 (channel) |
| D-2 | Roles: owner/partner only, or owner/admin/member/viewer | ✅ **Decided 2026-12-30:** owner/admin/member/viewer, exactly one owner, only owner/admin manage members | M1 |
| D-3 | Limits: max members per household, invite expiry, pending-invite cap | Max 10 members, 7-day expiry, ≤10 pending | M3 |
| D-4 | Spouse migration: existing `spouse` becomes a normal member (renameable/removable), no special semantics | ✅ **Decided 2026-12-30:** yes, normal member | M1 |
| D-5 | Supabase ownership: project/org, region, free vs paid tier, service-role key custody (never in repo/app) | Owner-held project | M2 |
| D-6 | Sign-out / removal: keep local copy (offline-first) vs wipe | Keep, with clear copy | M2 |
| D-7 | Combined scope with N members: "Combined = shared only, private hidden" (current D2 rule) | ✅ **Decided 2026-12-30:** keep — Combined hides everyone's private entries | M1 |

---

## 7. Acceptance criteria (story done when)

1. Primary (owner) can invite from Settings → Members, choosing a role;
   the invite link/code is shareable via the system share sheet.
2. Invitee on a second device accepts, signs in, and sees the household's
   **shared** data — never other members' private entries (RLS-verified).
3. Invites expire, are single-use, and can be revoked before acceptance;
   reused/expired links fail safely.
4. Owner/admin can remove a member; the removed member immediately loses
   server access; a member can leave.
5. Existing v0.2.0 installs upgrade with all data/attribution intact
   (me/spouse mapped), no forced onboarding.
6. Local-only use still works fully offline with no account.

---

## 8. Risks

- **Schema migration** (CHECK removal, attribution rewrite) is the
  irreversible step — fixture-tested, backup-first prompt.
- **Sync conflicts** (LWW) can silently overwrite — acceptable per PRD, but
  surface sync status / last-synced.
- **Private-data leakage** via backups/CSV remains until encrypted backup
  ships; invites widen the audience.
- **Token leakage** via forwarded links — mitigated per §5.
- **Expo Go limits:** deep links/auth redirects behave differently in Expo
  Go vs a dev build — device smoke becomes gating for M3.
- **Web demo** is public-URL `localStorage`; the invite landing page must
  not imply web data syncs unless M2 covers web too (decide in M2).

---

## 9. Out of scope

- Multiple households per user / household switching.
- Per-account or per-category sharing permissions beyond shared/private.
- Invite via SMS/WhatsApp API sending (share sheet only, unless D-1 says
  otherwise).
- End-to-end encryption of synced data; encrypted backups (separate
  roadmap item).
- Budgets/goals per member (M4 candidate, not committed).
- (Historical, pre-M1) any change to v0.2.0 behaviour under the plan-only PR.

---

## 10. Sizing summary

| Phase | Size | Backend needed | Ships alone |
|---|---|---|---|
| M1 N-member local | M | No | Yes |
| M2 Auth + sync | L | Supabase project | Yes (single-user sync) |
| M3 Invites | M | M2 | Yes — story complete |
| M4 Hardening | S–M | M3 | Incremental |
