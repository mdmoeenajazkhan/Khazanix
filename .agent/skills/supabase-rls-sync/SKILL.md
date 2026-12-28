---
name: supabase-rls-sync
description: Rules for implementing Khazanix delta sync (`updated_at > last_synced_at`), offline queue handling, Last-Write-Wins (LWW) conflict resolution, and Supabase PostgreSQL Row-Level Security (RLS) policies for shared vs. private household data.
---

# Supabase RLS & Delta Sync Skill

Use this skill when drafting or updating Supabase migrations, RLS policies, sync engines, or offline queue code.

## Security Guardrails (Non-Negotiable)
- **Never hardcode keys or URLs.** Only read `process.env.EXPO_PUBLIC_SUPABASE_URL` and `process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY`.
- **Never include `SUPABASE_SERVICE_ROLE_KEY` or database passwords** anywhere in client code, `app.json`, or `eas.json`.
- **Never bypass RLS** on domain tables; every table in `supabase/migrations/` must have `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`.

## Shared vs. Private RLS Pattern
- **SELECT:** Caller must be an active member of `household_id` (`public.is_household_member(household_id)`), AND `(visibility = 'shared' OR created_by = public.current_member_key(household_id))`.
- **INSERT:** Caller must be an active member AND `created_by = public.current_member_key(household_id)`.
- **UPDATE (including soft-delete):** Caller must be an active member AND have access to the existing row (`shared` or own `private` row). Keep `WITH CHECK (public.is_household_member(household_id))`.
- **DELETE:** Disallow hard deletes from clients in favor of soft-delete updates (`is_deleted = 1`).

## Delta Sync Protocol
1. **Cursor:** Store `last_synced_at` (ISO UTC string) per table in local `kv-store` (or a device-local table).
2. **Pull:** Query remote rows where `household_id = current` AND `updated_at > last_synced_at`, ordered ascending by `updated_at`.
3. **Merge:** Pass each `(local, remote)` pair through `resolveLastWriteWins()` from `src/utils/sync.ts`:
   - Newer `updated_at` wins.
   - Exact timestamp tie prefers `is_deleted = 1` (preventing delete resurrection).
4. **Push:** Collect local rows using `computeDeltaRecords(records, lastSyncedAt)` (including `is_deleted = 1` tombstones) and upsert in FK-safe order: `households` → `household_members` → `accounts` → `categories` (parents before children) → `recurring_renewals` → `transactions` → `attachments`.
5. **Offline Queue:** Treat network failures as retryable; never advance `last_synced_at` until both pull merge and push upsert succeed cleanly.
6. **Binary Vault Files:** Upload receipt images and policy PDFs separately to a private Supabase Storage bucket scoped under `{household_id}/{attachment_id}`; store only `storage_path` in the database row.
