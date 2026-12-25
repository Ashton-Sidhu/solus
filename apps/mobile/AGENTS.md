# Solus mobile

The mobile app is Solus code. It started from the T3 Code mobile app (MIT, see `LICENSE`), but it does not follow upstream. Do not keep code, types, or behavior because T3 has it.

## Structure

- `solus-core/` is the data layer: plain class stores with listeners, typed with `@solus/contracts` and `@solus/client-core`. It has no React Native screen code.
- `src/` is the screens. A screen reads a Solus store directly and renders Solus types. It does not translate Solus data into another shape first.
- A screen and its helpers go in the feature folder that owns them, `src/features/<feature>/`. A helper that three or more unrelated features use goes in `src/lib/`. The app object `solus` and the app-level effects are in `src/runtime.ts`.
- Do not add an import from `@t3tools/*`, `effect`, or `@effect/*`. The folders `src/solus/`, `src/state/`, and `src/connection/` were removed. Do not make them again.

## Rules

- Use the Solus vocabulary: host, session, project, folder, turn. Do not add new names with environment, thread, or shell for these concepts.
- State is in a store: a class with `readonly changes = new Listeners()`, answers (getters), and commands. A component reads it with `useListened(store.changes, () => store.answer())`. The `read` callback must be cheap and must return the same reference while the value is the same.
- A hot store (the transcript, the session list) has keyed listeners, so one changed item renders one row. Do not add a derivation that walks the whole transcript or the whole list for one token or one row change.
- A streamed token, a keystroke, and a keyboard frame must not render a screen-level component.
- Keep Solus in charge of account and organization scope, host selection, permissions (`solus.connections.may(hostId, permission)`), transport, and signed resources. A reconnect or an account switch must invalidate the reads of the previous connection.
- Do not rename native modules (`modules/t3-*`). A rename needs a native build to prove it.

## Checks

- The typecheck is the gate: `npm run typecheck` in `apps/mobile` (the TypeScript checker of the repository root, `../../node_modules/.bin/tsc --noEmit -p tsconfig.json`; run `bun install` at the root first), or `bun run check apps/mobile/<paths>` from the root, which also lints. The error count must not go up. The errors that remain are in the root packages `packages/{contracts,client-core,document-model}`, which this config checks with `noUncheckedIndexedAccess`. `bun run lint:mobile` lints the whole app.
- The typecheck does not prove behavior. Verify user-visible changes on a simulator or emulator with the [run-mobile skill](../../.claude/skills/run-mobile/SKILL.md): it opens a device in the Solus Devices pane, runs the dev client against the seeded `bun run dev:headless` backend, and pairs it. State in your report what still needs a physical device or a release build.
- Read [Mobile development lifecycle](../../docs/internals/13_mobile-development.md) before editing a native module or `app.config.ts`.
