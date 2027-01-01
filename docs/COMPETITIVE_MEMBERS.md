# Members & Workspaces — Competitive Analysis (Epic #33)

**Date:** 2026-12-30 · **Baseline:** main `b925335`, M1 N-member local model shipped; accounts/sync/invites not built (#23, INVITES_PLAN M2–M4; decisions D-1/D-3/D-5/D-6 + E2EE vs RLS pending)
**Question from owner:** How can members be added (e.g. family) without hardcoding relationships like "wife"? Not a two-person app — shared in complex setups too, e.g. a company tracking expenses. Analysis + tracking issues (Epic #33, stories #34–#40, tasks #41–#42) before any implementation. Update: #34 relationship-free member profiles (optional display-only label, placeholder members, names-only onboarding) and #35 multiple workspaces with switching (household/group/company, membership per workspace with `person_id`, strict isolation, archive read-only, backup all-vs-one, ADR-003) and #36 roles/capabilities matrix + append-only audit log + approver pointer and #40 member lifecycle (inactive/leave/remove/bring-back/ownership transfer, retention copy) shipped in Unreleased after this analysis; the rest of §§5–6 is not shipped. Members still share one device until invites/sync (#37/#23).

Prices/features checked Dec 2026 from official help/pricing pages where available; Indian fintech pricing changes often — verify in-app before quoting externally. ND = not documented in sources checked.

---

## 1. Current state audit (evidence)

**Already right (M1):**
- N members on one device, member UUIDs, roles `owner/admin/member/viewer` (exactly one owner, only owner/admin manage members), dynamic Combined + per-member scopes, private entries hidden outside creator scope incl. Combined (D-2/D-4/D-7 decided 2026-12-30; docs/INVITES_PLAN.md §4/§6, docs/PRD.md §2/§3).
- No relationship field anywhere: the former fixed `me/spouse` keys were migrated to UUIDs; "Spouse" survives only as an editable seed display name (src/db/seedData.ts). Relationship is already not logic — but it is also not yet an optional label, and onboarding still frames "you + optional second member".
- Viewer read-only enforced in UI + repository author guard; budgets/goals already have household-vs-personal scope model (#18/#22) that a group model must reuse, not duplicate.
- Every domain table carries `household_id` + `created_by` (member UUID) + `visibility` — the sync-ready shape.

**Gaps vs the owner's ask:**
1. **Exactly one household.** No workspace/group abstraction, no switching, no second ledger (parents' home, flat, club, company). INVITES_PLAN §9 explicitly lists multiple households as out of scope — that decision is what this analysis revisits.
2. **Members ≠ people with phones.** No identity, invite, or join; roles on a shared device are a workflow/accidental-edit guard, not access control (anyone holding the unlocked phone can switch active member). Private hiding is view filtering, stated honestly in Settings/privacy docs.
3. **No member lifecycle beyond remove:** no leave, ownership transfer, inactive-for-new-entries, placeholder participant (person in ledger without login — child, elder, guest, employee), claim-on-join, or audit log of role/member changes.
4. **No company semantics:** no submit/approve, reimbursement status, project/cost-centre dimension, accountant/auditor role, or period close. Tags/trips exist (#20) but are not governance.
5. **No settle-up between members** (who owes whom) — deliberately excluded earlier (friend-group IOUs were an anti-goal in Epic #16); flatmate/club scenarios reopen that question in a bounded way.

## 2. Competitor matrix

### Household / couples
| App | Container | Roles | Private vs shared | Invite | Removal | Pricing |
|---|---|---|---|---|---|---|
| Monarch Money | One Household, one dashboard/budget; existing account can't be invited (one household per login in practice) | Admin/Owner, Member (full edit), Professional (advisor); no view-only | **None** — everyone sees all accounts/transactions; "shared views" only label mine/theirs/shared | Email, admin only | Destructive: departing member's accounts + manual transactions deleted | ~US$99.99/yr household, members free |
| YNAB Together | Group (subscription) containing multiple Plans; **one group per email** | Group Manager (sees/edits all plans), Member, Plan Owner; no view-only | Plan-level opt-in sharing, but manager sees every plan | Email, 14-day expiry | Owned plans leave with person; shared access ends both ways | Max 6 people, ~US$109/yr, members free |
| Fold Money Spaces | Space = shared **totals view** over separate accounts, not a shared ledger | None documented; symmetric consent | Strongest: choose asset types/accounts; others see totals, never transactions/holdings/account numbers | Phone number; invitee chooses disclosure | Leave anytime, numbers leave, nothing kept | Free ≤3 people, Plus (₹999/yr) ≤8 |
| Money Manager (Realbyte) | None — personal ledger | None | Device passcode only | None | n/a | Free w/ ads + account cap; sync sub |
| Actual Budget | Self-hosted server, separate budget files; access per file | Server Basic/Admin + budget Owner; no viewer | Boundary = budget file | Admin pre-creates user (OpenID) | Disable/delete user, transfer ownership | Free OSS, no per-seat |
| Firefly III | Instance, **separate administration per user**, no sharing | Owner (registration) only; sharing = share password | Total separation | Self-register | n/a | Free OSS, unlimited users |

Sources: Monarch help (Couples/Households; Add Members), YNAB Together support, Fold blog "Family net worth Spaces" + FAQ, Actual Budget multi-user docs, Firefly III multi-user docs/FAQ, Realbyte policy/listings. Full URLs in §8.

### Groups / shared expenses
| App | Container | Roles | Invite | Lifecycle | Pricing |
|---|---|---|---|---|---|
| Splitwise | Many groups + non-group expenses; placeholder members before acceptance | **None** — no admins; any member/involved person can edit/delete; notifications+activity compensate | Solo group workaround; no viewer/expense privacy | Can't remove with outstanding balance; simplify debts | Free: 4 expenses/day + ads; Pro per-person (~₹999/yr reported India) |
| Tricount | Tricount ledger ≤50 people, one base currency | None — link = read/write key for anyone holding it | Link/QR, claim participant | Removal Android-only, unreferenced only; archive | Free, premium discontinued; export via support |
| Settle Up | Many groups; **members are virtual per-group entities separate from users**; "This is me" link | Owner / read-write / **read-only**; default permission per group | Link/QR, browser view without app | Mark inactive (history kept), archive, owner restores; weights, multi-payer | Free w/ ads; Premium individual or **per-group covering all members** |
| Splid | Group chosen **local-only or shared** per group | Minimal | 9-char code | Local delete vs shared delete-for-all | Free 1 group, Plus unlimited |

Sources: Splitwise/Tricount/Settle Up help + API docs, Splid comparisons. §8.

### Company / team expense
| Tool | Container | Roles | Approvals | Accountant | Pricing |
|---|---|---|---|---|---|
| Expensify | Multiple Workspaces | Member, Workspace Admin; Control adds Card/People/Payments Admin, **Auditor**, Guest | Submit&Close / Submit&Approve / Advanced multi-level + category/tag approvers | Auditor view+comment, Control-only | Collect $5/member/mo; Control $18–36 |
| Zoho Expense (India SMB) | Multiple Organisations, switchable | Submitter / Approver / Admin; custom roles paid | Hierarchical all plans; "Submits To" pointer; Approved ≠ Reimbursed queue | No default; custom role (paid) | Free ≤3 users; ₹79–149/user/mo, min 5 users |
| Ramp / Brex | Entities, departments/cost centres | Base role + additive add-ons (Manager, Finance…); View-Only Admin / Bookkeeper read-only | Amount/role routing; paid: dept/vendor/GL routing, custom roles | Accounting / external bookkeeper read-only | Free tier; Plus/Premium $12–15/user/mo |
| RazorpayX | Merchant account, user groups | Preset + custom checkbox roles; maker-checker | Amount-range, ≤2 steps, AND/OR | CA custom role higher plans | Flat per business ₹1,499+/mo |
| Volopay / Fyle / Happay | Org; Fyle multi-org paid | Admin/Member/External Accountant; Fyle adds Verifier/Finance/Auditor; Happay Admin/Manager/Finance | Multi-level by dept/amount/category (≤5 tiers claimed) | Volopay accountant can edit (not pure RO); Fyle Auditor view/export | Sales-led or $11.99–14.99/active user, min 5–10 |

Sources: Expensify/Zoho/Ramp/Brex/RazorpayX/Volopay/Fyle help & pricing. §8.

## 3. What the market teaches

1. **Household apps are permission-poor; Khazanix is already richer.** Monarch/YNAB give members full edit and no hiding; Fold has consent but no ledger. Our owner/admin/member/viewer + private-hidden is a differentiator — keep viewer, keep "private even from owner/admin and Combined".
2. **The container is the product.** Winners model a container (Household/Group/Workspace/Organisation/Space) and membership in it; losers hardcode people. YNAB one-group-per-email and Monarch can't-invite-existing-account are friction to avoid: membership must be `workspace + person + role`, so one person joins home + parents + company.
3. **Members ≠ users.** Settle Up/Splitwise placeholders prove a person can be in the ledger before/without a login — essential for children, elders, guests, domestic staff, employees who only submit. Claim-on-join prevents duplicates.
4. **Approver is a relationship, not a role** (Zoho "Submits To", Fyle ≤3 approvers, Ramp Manager add-on). Company mode needs a submits-to pointer, not a workflow engine.
5. **Approved ≠ reimbursed.** Zoho/Expensify keep an Awaiting-Reimbursement queue; Indian SMBs pay via UPI/bank outside the app — record paid-via + reference manually.
6. **Removal ≠ deletion.** Zoho keeps leaver records; Settle Up inactivates; Splitwise blocks removal with balance. Monarch's destructive removal is the anti-pattern. Deactivate, keep attribution, warn if sole approver (RazorpayX blocked-approval failure).
7. **Per-seat pricing punishes families and tiny companies.** Household tools bundle members; Zoho/Fyle 5–10 user minimums exclude 2–4 person firms. If monetised: household/group plan covering all members, approvers/accountants free, never charge per spouse.
8. **Local-only → optionally shared per container** (Splid) is the local-first progression: a workspace that never syncs never leaves the device; invite grants that workspace only.

## 4. Personas & scenarios

- **Couple (today):** two members, shared + private, one or two phones. Must stay zero-friction; no workspace jargon forced on them.
- **Joint family:** parents + adult children + spouses under one roof or across cities; elder viewer (large text), caregiver admin without ownership, household + personal budgets. Fold's adult-children-helping-parents case, but with a real ledger.
- **Flatmates:** monthly close, unequal shares (room size), deposits, join/leave dates, settle-up. Splitwise territory, bounded.
- **Caregiver + parents:** adult child manages parents' renewals/medical; parents viewer or placeholder; totals-only option.
- **Accountant/CA viewer:** read-only, expiring, export for FY; never sees private entries. (Monarch Professional / Expensify Auditor / Brex Bookkeeper pattern.)
- **Small company/team (2–20):** employees submit, manager approves, owner/finance reimburses; project/cost-centre tag; CA read-only; no cards/payroll/GST invoicing.
- **Club/society:** treasurer admin, committee viewers, contributions income, exportable statement, archive per year/event.

## 5. Recommended model

**One abstraction: Workspace.** Types: `household` (default, existing data), `group` (flat/trip/club), `company`. Same tables (`household_id` → workspace id semantics), type drives defaults/templates/copy, not separate code paths. A person (identity, future auth user) has memberships in many workspaces; a member profile exists in a workspace before any login (placeholder → claimed on invite accept).

- **Relationship = optional free-text label** on the member profile ("Amma", "Flatmate", "Accounts"), display-only, never read by logic, never required, never an enum. Onboarding asks names, not relationships.
- **Roles (fixed, no custom-role builder):** Owner (exactly one, transferable), Admin, Member, Viewer — plus company-mode **Approver** capability via submits-to pointer and **Accountant** = viewer + export + FY/reports, time-boxed. Capability matrix in Story 3; enforced in repository + RLS when sync lands, UI gating before.
- **Scope rules unchanged per workspace:** Combined = shared only; private hidden outside creator everywhere; workspaces never mix (no cross-workspace Combined, no private leakage into company/club).
- **Company boundary — build:** submit/approve (≤2 levels: approver → owner/finance, amount threshold), status Draft→Submitted→Approved/Rejected/Sent-back→Reimbursed (paid-via + reference), project/cost-centre as one dimension, maker-checker guardrail (no sole self-approval above threshold; owner self-approve explicit + audit-logged), CA read-only share, audit log, CSV/Tally-friendly export.
- **Company boundary — do NOT build:** payroll, GST invoicing/filing, corporate cards/limits, bank payouts, HRIS/SCIM/SSO, custom roles, multi-level/policy workflow engine, per-seat billing. Those are Expensify/Zoho/Ramp's game; ours is private local-first money that a small team can also use.
- **Settle-up:** bounded — per-group balances + record external (UPI) payment; no money custody, no cross-workspace netting by default. Revisit Epic #16 anti-goal explicitly rather than drifting into Splitwise.
- **Lifecycle:** Invited → Active → Inactive (no new entries) → Removed/Left; shared history stays attributed; private data exportable then removable; owner transfers before leaving; archive workspace/group instead of delete.

## 6. Phased roadmap (mapped to existing work, no duplication)

- **Now (local, no backend):** #34 relationship-free member profiles + labels — **shipped in Unreleased**; #35 multiple workspaces + switching (local) — **shipped in Unreleased**; #36 roles/capabilities matrix formalised + audit log — **shipped in Unreleased**; #40 member lifecycle (inactive/transfer/archive) — **shipped in Unreleased**; #42 permission-matrix test plan. All ship offline, spouse flow unchanged (switcher invisible with one workspace).
- **Next (with #23 M2–M3):** #37 invite/join own phone per workspace (link+code, role pre-assigned, claim placeholder, expiry/revoke) — extends #23/INVITES_PLAN from one household to any workspace; #39 accountant read-only share (expiring).
- **Later (company mode, #38):** submit/approve + reimbursement status, project/cost-centre dimension, CA export pack, period close. Gated on workspace + invites proving out; company is a workspace type, not a second app.
- **Explicitly not planned:** payroll/GST/cards/payouts/HRIS/custom roles/workflow engine/per-seat pricing.

Sequencing: profiles/labels and capability matrix first (cheap, de-risks schema), workspaces second (the structural change), lifecycle with workspaces, invites only with #23 decisions (D-1/D-3/D-5/D-6, E2EE vs RLS), company mode last.

## 7. Risks

- **Complexity for spouse:** workspace switching must be invisible for single-household users; default workspace, plain words ("Home", not "Workspace" in household copy).
- **Privacy promise:** sync/invites/company widen audience; WHAT_WE_NEVER_COLLECT + SECURITY_AND_PRIVACY must update before each phase ships; private-hidden must hold in RLS, exports, notifications, accountant share.
- **Scope creep into ERP:** company mode is the wedge and the trap; boundary list above is a product decision to defend.
- **Migration:** single-household data → default workspace must be lossless incl. backups v1–v6; fixture-tested.
- **Per-seat anti-pattern:** never charge per family member; if paid, per-workspace/sync value.

## 8. Sources (accessed 2026-12-30)

Household: https://help.monarch.com/hc/en-us/articles/20926382202004-Monarch-for-Couples-and-Households · https://help.monarch.com/hc/en-us/articles/360048393452-Add-Members-to-an-Existing-Account · https://support.ynab.com/en_us/ynab-together-B1nS78Cki · https://fold.money/blog/family-net-worth-spaces · https://fold.money/faq · https://actualbudget.org/docs/config/multi-user/ · https://docs.firefly-iii.org/how-to/firefly-iii/features/multi-user/ · https://docs.firefly-iii.org/references/faq/firefly-iii/general/
Groups: https://kb.splitwise.com/groups/can-i-prevent-group-members-from-changing-expenses-or-set-permissions · https://kb.splitwise.com/getting-started/can-i-add-a-friend-without-adding-their-email-address-or-phone-number · https://kb.splitwise.com/groups/how-do-i-remove-a-person-from-a-group · https://help.tricount.com/articles/tricount-faqs · https://api.settleup.io/entities/ · https://apps.apple.com/in/app/settle-up-group-expenses/id737534985
Company: https://help.expensify.com/articles/new-expensify/workspaces/Understand-Workspace-Roles-and-Permissions · https://help.expensify.com/articles/expensify-classic/reports/Report-Approvals · https://www.zoho.com/in/expense/help/setting-up-organization/manage-organization · https://www.zoho.com/in/expense/kb/admin/approvals/user-roles/ · https://www.zoho.com/uk/expense/help/managing-users/create-roles/ · https://www.zoho.com/in/expense/help/managing-users/add-users/ · https://support.ramp.com/user-roles-overview/ · https://www.brex.com/support/brex-role-types-and-permissions · https://razorpay.com/docs/x/manage-teams/approval-workflow · https://help.volopay.co/en/articles/9223814-understanding-volopay-roles · https://www.fylehq.com/help/en/articles/2622001-available-employees-roles-in-sage-expense-management
