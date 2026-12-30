# Architecture — Khazanix

## 1. High-Level Design
Khazanix is a **local-first** React Native + Expo application. The UI reads and writes solely against a local repository interface (`KhazanixRepository`), guaranteeing instant responsiveness, full offline usability, and zero cloud lock-in.

- **Android & iOS (`src/db/index.ts` → `SqliteKhazanixRepository`):** Backed by `expo-sqlite` (`khazanix.db`) in **WAL mode** with `PRAGMA foreign_keys = ON` and versioned migrations via `PRAGMA user_version`. Device-only flags (last used account, biometric toggle, active author) live in `expo-sqlite/kv-store`.
- **Expo Web / PWA (`src/db/index.web.ts` → `WebKhazanixRepository`):** Lightweight `localStorage` adapter implementing the exact same `KhazanixRepository` contract so Web preview works without requiring COOP/COEP headers for SQLite WASM.

## 2. Sync-Ready Data Contract
Every row in every domain table carries six mandatory metadata columns:

| Column | Type | Purpose |
|---|---|---|
| `id` | UUID string | Client-side UUID v4 (`expo-crypto`), preventing ID collisions when two phones create records offline. |
| `household_id` | string | **Workspace id** (#35/ADR-003): `households` is the workspace table, each row belongs to exactly one workspace (first workspace keeps `'local-household'`). |
| `created_by` | member UUID | Tracks authorship (`household_members.id`) for household filtering and future RLS checks. Legacy `me`/`spouse` keys migrated in schema v2 (M1). |
| `updated_at` | ISO 8601 UTC | Monotonic change timestamp used for delta queries (`updated_at > last_synced_at`) and LWW resolution. |
| `is_deleted` | `0 \| 1` | Tombstone soft-delete flag so deletions propagate safely across devices. |
| `visibility` | `'shared' \| 'private'` | Controls whether a row is visible to other members (Combined/other scopes today; cloud sync later) (defaults to `'shared'`). |

## 3. Conflict Resolution (Last-Write-Wins)
Implemented in [`src/utils/sync.ts`](../src/utils/sync.ts) via `resolveLastWriteWins(local, remote)`:
1. Parse both `updated_at` timestamps as UTC epoch milliseconds.
2. The record with the strictly newer `updated_at` wins.
3. On exact timestamp ties, prefer `is_deleted = 1` so an intentional delete is not accidentally resurrected.
4. Both JSON backup imports and future Supabase pull merges reuse this exact function.

## 4. Transactional Flows
- **Versioned Migrations:** Each migration executes inside `withExclusiveTransactionAsync`, updating `PRAGMA user_version` atomically.
- **Mark Renewal as Paid:** Atomically updates `last_paid_at`, advances `next_due_date` (month-end clamped via `advanceRenewalDueDate`), and optionally inserts a linked expense transaction (`renewal_id`).
- **Backup Import:** Validates schema version and sync metadata before merging only winning LWW rows inside a single transaction (parent categories inserted before child categories to satisfy FK constraints).

## 5. Supabase + RLS Migration Path (Phase 2/3)
1. Provision a free-tier Supabase project and apply [`supabase/migrations/001_init.sql`](../supabase/migrations/001_init.sql).
2. Add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` to `.env.local`.
3. Map each local workspace id (`household_id`) to its authenticated workspace UUID during initial upload; RLS checks membership in the row's workspace.
4. Add a `sync_state` cursor storing `last_synced_at` per table plus an offline retry queue.
5. Push local delta (`updated_at > last_synced_at`) via upserts honoring RLS; pull remote delta and merge with `resolveLastWriteWins`.
6. Upload vault binary files separately to a private Supabase Storage bucket scoped by `{household_id}/{attachment_id}` and store the resulting `storage_path`.

## 5b. Workspaces (#35, ADR-003)
Home/Parents/Flat/Company are separate ledgers in one app. `AppDataContext`
exposes only an active-workspace-scoped snapshot (`scopeSnapshotToWorkspace`
in `src/utils/workspaces.ts`), so every list/total/search/export/reminder is
computed inside one workspace; both repositories additionally reject writes
whose author, row or references belong to another workspace or to an archived
(read-only) workspace. A member row is a membership in one workspace;
`person_id` links the same person across workspaces with a role in each.
Switching persists the active workspace + remembered member per workspace and
resets Combined/member scope; the switcher is invisible with one workspace.
Schema v8 is additive (existing household → first workspace, lossless).

## 6. Module Boundaries
Pure domain logic (`src/utils/finance.ts`, `src/utils/sync.ts`, `src/db/seedData.ts`) has zero React Native or Expo imports so unit tests execute directly in Node.js (`npm run test`).
