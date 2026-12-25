# Mobile development lifecycle

Adapted from T3 Code's mobile development notes (MIT). To run and verify the app, use the [run-mobile skill](../../.claude/skills/run-mobile/SKILL.md).

## Native module traps

- **Native module `file:` copies.** The `@t3tools/*` modules under `apps/mobile/modules/` are `file:`
  dependencies that pnpm copies into its virtual store (`apps/mobile/node_modules/.pnpm`). Xcode and
  Gradle compile the worktree directly, but Metro bundles the pnpm copy: rerun `bun run mobile:install`
  after editing a module's TypeScript, or the change will not appear on the device.
- **Dev client and native changes.** Metro reloads JavaScript only. A change to native dependencies,
  `modules/`, `plugins/`, or `app.config.ts` needs a new dev client build; the `ios/` and `android/`
  folders are generated and ignored, so edit their sources rather than the generated projects.

## React Compiler

Expo enables the compiler through `experiments.reactCompiler` in `app.config.ts` (not
`babel.config.js`). A component the compiler cannot compile ships unmemoized without a warning, so a
store read or callback that relies on memoization can rerender far more than it appears to.
Keep components compilable and do not add manual `useMemo`/`useCallback`/`memo` as a workaround
without checking why the compiler bailed out.
