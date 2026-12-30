---
name: sqlite-schema-migration
description: Rules and workflow for adding or modifying expo-sqlite tables, columns, indexes, and versioned migrations in Khazanix while preserving sync metadata and Supabase/doc parity.
---

# SQLite Schema Migration Skill

Use this skill whenever adding a table, altering a column, or adding an index in Khazanix's local database (`src/db/schema.ts`).

## Mandatory Invariants
1. **Sync Metadata on Every Domain Table:**
   - `id TEXT PRIMARY KEY NOT NULL` (client-generated UUID via `expo-crypto`, **never** `INTEGER PRIMARY KEY AUTOINCREMENT`)
   - `household_id TEXT NOT NULL` (default `'local-household'` in Phase 1)
   - `created_by TEXT NOT NULL` (member UUID, `household_members.id`; legacy `me`/`spouse` retired in schema v2)
   - `updated_at TEXT NOT NULL` (ISO 8601 UTC string)
   - `is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1))`
   - `visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private'))`
2. **Versioned Migrations Only:**
   - Never mutate an already-shipped entry in `MIGRATIONS` inside `src/db/schema.ts`.
   - Always append a new `{ version: N + 1, name: '00N_...', sql: '...' }` object.
   - `SqliteKhazanixRepository.runMigrations()` executes each pending migration inside `withExclusiveTransactionAsync` and bumps `PRAGMA user_version`.
3. **Parameterized Queries & Soft Deletes:**
   - Always bind SQL inputs with `?` placeholders in `src/db/sqliteRepository.ts`.
   - Implement deletes as `UPDATE <table> SET is_deleted = 1, updated_at = ? WHERE id = ?`.
4. **Three-Way Parity Checklist:**
   Update all of the following in the same change:
   - `src/db/schema.ts` (new SQLite migration)
   - `src/types/domain.ts` (TypeScript interfaces)
   - `src/db/sqliteRepository.ts` & `src/db/webRepository.ts` (CRUD + backup import/export)
   - `docs/SCHEMA.md` (logical schema documentation)
   - `supabase/migrations/00X_*.sql` (matching Postgres DDL + RLS policies)
   - `src/utils/sync.ts` (if backup schema or required table list changes)

## Verification
After any schema change, run:
```bash
npm run typecheck
npm run test
npm run lint
```
Also verify a fresh database install AND upgrading an existing `PRAGMA user_version` database both succeed cleanly.
