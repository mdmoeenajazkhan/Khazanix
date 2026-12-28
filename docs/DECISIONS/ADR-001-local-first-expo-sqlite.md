# ADR-001: Local-First `expo-sqlite` + UUIDs + Supabase Migration Path

- **Status:** Accepted
- **Date:** 2026-12-28

## Context
We need a Personal & Family Finance mobile app for two household members (Android & iOS) that:
1. Works immediately for free in Expo Go with no Mac or paid Apple Developer account required during development.
2. Stores sensitive financial history privately on-device with zero mandatory cloud dependency in Phase 1.
3. Supports a low-friction upgrade path to multi-device family sync (owner + spouse) on a free tier later.
4. Allows sideloading a free Android `.apk` for family phones via EAS Build.

## Decision
1. **Cross-Platform Framework:** React Native + Expo (SDK 58, TypeScript) using Expo Go–compatible modules only.
2. **Local Storage Engine:** `expo-sqlite` (WAL mode, foreign keys enabled, `PRAGMA user_version` migrations) wrapped behind a `KhazanixRepository` interface. A lightweight `localStorage` adapter (`src/db/index.web.ts`) keeps Expo Web / PWA previews functional without requiring COOP/COEP SharedArrayBuffer headers.
3. **Sync-Ready Schema From Day 1:** Every domain row includes client-generated UUID v4 `id` (`expo-crypto`), `household_id`, `created_by`, `updated_at` (ISO UTC), `is_deleted` (`0 | 1`), and `visibility` (`'shared' | 'private'`).
4. **Conflict Strategy:** Last-Write-Wins (LWW) on `updated_at`, preferring `is_deleted = 1` on exact ties.
5. **Cloud Sync Target (Phase 2/3):** Supabase free tier (PostgreSQL + Auth + Row-Level Security + private Storage), mirrored in `supabase/migrations/001_init.sql`.

## Consequences
- **Pros:**
  - Zero server cost and instant offline performance in Phase 1.
  - Zero ID collisions when two devices record expenses offline and merge later.
  - Clean separation between domain logic (`src/utils/`) and native storage, enabling fast Node unit tests.
  - Free Android APK distribution via `eas build -p android --profile preview` and zero-cost iOS testing via Expo Go.
- **Cons / Tradeoffs:**
  - LWW overwrites concurrent edits to the exact same record (acceptable for a 2-person household ledger where transactions are mostly append-only).
  - Local-only vault files stay on the device until Phase 2 Supabase Storage upload is added.
  - Schema changes require updating three artifacts together (`src/db/schema.ts`, `docs/SCHEMA.md`, `supabase/migrations/`), enforced by the `sqlite-schema-migration` agent skill.
