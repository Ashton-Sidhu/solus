# Testing

Adapted from T3 Code's internal docs (MIT).

How to prove a change with tests, and what to ask for in review.

## What to test

- **Proof is not a permanent test.** Every fix needs proof in the PR's Verification section: a repro command, a disposable test, a real-app check, a log trace, or before/after captures. Write unit tests for the behavior you are changing, run them, and delete them before you commit. `Tests kept: none` is the normal outcome.
- **Test at one layer**, the lowest one that fails on `main`. When a shared helper fixes several call sites, test one caller, not every wrapper or every client.
- **Leave out** what types and Zod schemas already guarantee, mock-call mirrors, callback wiring, and cosmetic, copy, focus, or threshold tweaks. Those get before/after captures.
- **In review**, flag a committed unit test and ask for the proof in Verification instead. Do not ask for tests of exotic edges.

## Disposable unit tests

- Put them in `tests/unit/` and run `bun run test <paths>`. [`bunfig.toml`](../../bunfig.toml) roots tests in `tests/` and preloads [`tests/preload.ts`](../../tests/preload.ts) for every run.
- Pass paths. A bare word only filters file names under `tests/`, so a test beside its source needs `./packages/...`. Bun also treats `*.spec.ts` as tests, so `bun run test` with no paths loads the Playwright workflows and fails.
- `check:changed` runs only tracked tests near the files you changed. It does not run your disposable test; run it yourself.
- Tests run under Bun, but the host runs under Node or Electron. The preload maps `node:sqlite` to a [`bun:sqlite` shim](../../tests/benchmarks/helpers/bun-sqlite.ts). A fix that depends on Node-only behavior also needs a real-app check.
- The preload gives each run a temporary `SOLUS_DATA_DIR` and log file, and selects SQLite. It selects Postgres only when `DATABASE_URL` equals `SOLUS_TEST_DATABASE_URL`. [`test-safety.ts`](../../packages/server/src/db/test-safety.ts) then refuses a SQLite file outside the temporary directory and any other Postgres database. Make a test's own directory with `mkdtemp`; do not work around the guard.
- `mock.module` replaces a module for the rest of the `bun test` process, not only its own file, so the mock leaks into every file that runs after it. Prefer passing a fake in. Run a file that mocks modules on its own.

## Waiting for work

- Never sleep and hope. Await the milestone the code exposes: the returned promise, the service's own `settled()` or `flush()` (such as [`SessionExecutionRecorder`](../../packages/server/src/execution/sessions/session-execution-recorder.ts) or [`WorkLiveManager`](../../packages/server/src/work-live/work-live-manager.ts)), or an event you subscribed to before acting.
- For time-dependent logic, use Bun's fake timers (`jest.useFakeTimers()`, `setSystemTime` from `bun:test`). Assert on events and counts, not elapsed time.
- In Playwright, use web-first assertions (`expect(locator).toBeVisible()`, `expect.poll`), never `page.waitForTimeout`.

## End-to-end workflows

The committed tests are Playwright workflows in [`tests/e2e/workflows`](../../tests/e2e/workflows). They drive the built desktop app through Electron.

- The [fixture](../../tests/e2e/fixtures/electron-app.ts) launches `dist/main/index.js` for each test with a fresh temporary `--user-data-dir`, a `SOLUS_DATA_DIR` inside it, and `SOLUS_TEST_MODE=1`. A [fake `claude`](../../tests/e2e/fixtures/bin/claude) on `PATH` answers the CLI's login and version probes. Tests share no state.
- They need the test build (`bun run build:test`, `BUILD_TARGET=test`). It swaps the agent backend registry and the skills provider for the mocks in [`tests/e2e/mock`](../../tests/e2e/mock). [`global-setup.ts`](../../tests/e2e/global-setup.ts) refuses to run without `dist/`. Agents do not build: run against the developer's build, or rely on CI.
- The mock agent reacts to directives in the prompt, such as `__MOCK_PERMISSION__` or `__MOCK_PLAN__` ([`mock-backend.ts`](../../tests/e2e/mock/mock-backend.ts)). When a workflow needs a new agent behavior, add a directive there.
- [`electron.vite.config.ts`](../../electron.vite.config.ts) swaps the mocks by matching the exact import specifiers in [`boot-core.ts`](../../packages/server/src/boot-core.ts) and [`skills-handlers.ts`](../../packages/server/src/transport/handlers/skills-handlers.ts). Change either import and the test build quietly ships the real modules. The [Lab build](../../packages/lab/src/build.ts) swaps the same two modules by resolved path.
- CI runs only tests tagged `{ tag: '@ci' }`, on Linux under xvfb ([`test.yml`](../../.github/workflows/test.yml)). Retries are off ([`playwright.config.ts`](../../playwright.config.ts)), so a flaky tagged test fails the job. Untagged tests run only locally (`bun run test:e2e` or `bunx playwright test`).
- A test that opens real folders outside its temporary directory needs a CI setup step; the job creates the folders the directory picker tests open.
- Reuse the page objects in [`tests/e2e/helpers`](../../tests/e2e/helpers). Extend an existing workflow file before adding one.
- The suite covers the desktop app only. It does not cover the web client served from `apps/client`, mobile, remote hosts, or real provider protocols.

## Real-app checks

- Give user-visible changes one pass in a real client. The [`run-app` skill](../../.claude/skills/run-app/SKILL.md) drives web and desktop UI against `bun run dev:headless`, with seeded `.solus-dev` state and the free `Replay (dev)` provider. The [`run-mobile` skill](../../.claude/skills/run-mobile/SKILL.md) drives the iOS and Android dev client against the same backend. Only the primary agent starts dev servers.
- For window, tray, or IPC behavior the web client cannot reach, write a disposable Playwright `_electron` script that follows the e2e fixture (see `run-app`).
- For a change that involves more than one person, device, or host, or the cloud, use the [Lab](../../packages/lab/README.md). It boots real hosts on temporary data with mock backends and scripted personas, through the [`verify-multiplayer` skill](../../.claude/skills/verify-multiplayer/SKILL.md) or `bun lab build` then `bun lab run <scenario>`.
