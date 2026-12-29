# Contributing to Khazanix

Thanks for helping! Khazanix is AGPL-3.0; contributions are accepted under the same license.

## Setup
```bash
npm install
npx expo start   # scan QR with Expo Go (Android/iOS), same Wi-Fi or --tunnel
```

## Before opening a PR, all must pass
```bash
npm run typecheck
npm run lint
npm run test
npm run doctor
npm run build:web
```
CI runs the same checks plus CodeQL on every PR.

## Dependencies
- Expo-managed packages (`react`, `react-dom`, `react-native`, `react-native-web`, `expo*`) must stay aligned with the Expo SDK — update them only via `npx expo install --fix` when upgrading the SDK. Dependabot is configured to ignore them; do not merge bumps that move them past SDK expectations (`npm run doctor` will fail).
- ESLint stays on 9.x until `eslint-config-expo` supports ESLint 10 (its plugins cap eslint at ^9; ESLint 10 crashes lint). Dependabot ignores eslint >=10.

## Ground rules (see AGENTS.md)
- Local-first: no network calls or analytics in Phase 1; data stays on device.
- Every domain row keeps sync metadata (UUID id, household_id, created_by, updated_at, is_deleted, visibility); soft delete only.
- Expo Go-compatible modules only; no custom native code.
- Plain language in UI (developer terms only under Settings → Advanced); ≥44px labelled touch targets; both light/dark themes.
- Never commit .env files, keys, real backups/exports, or databases.
- Update docs (README/CHANGELOG/DESIGN as relevant) with behaviour changes; add unit tests for pure logic.

## PR flow
Fork → branch → PR against `main` with the template filled in. Small, focused PRs merge fastest. Good first issues are labelled on GitHub.
