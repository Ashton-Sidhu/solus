# Solus mobile

The Solus app for iOS and Android. `apps/mobile` contains the Expo app, its pnpm workspace, and its native dependencies. The screens started from the T3 Code mobile app (MIT, see `LICENSE`); the app is Solus code and does not follow T3 Code (`docs/plans/mobile-native.md`).

## Run locally

From the Solus repository root, install both workspaces. The native workspace uses the versions of React Native and the native patches in its own pnpm lockfile.

```sh
bun install
bun run mobile:install
cd apps/mobile
APP_VARIANT=development npx expo run:ios
```

For Android use `APP_VARIANT=development npx expo run:android`. For a production native build use `APP_VARIANT=production`. The production bundle and Android package use `sh.solus.mobile` and the `solus` URL scheme.

## Source and checks

- `src/features/<feature>/` contains the screens and their helpers, one folder for each feature. `src/lib/` contains the helpers that many features use. `src/runtime.ts` makes the app object `solus` and starts the app-level effects.
- `solus-core/` contains the host client, the stores, and shared conversation logic. The app reads the same RPC contracts as the other Solus clients.
- `modules/solus-lan-discovery/` contains the native LAN discovery module.
- Other workspace destinations show WIP where a Solus integration is pending.

Run the mobile typecheck after `bun install` at the Solus repository root.

```sh
cd apps/mobile
npm exec --yes --package=pnpm@12.14.0 -- pnpm run typecheck
```
