# Development

Adapted from T3 Code's development guide (MIT).

## First checkout

Install the requirements:

- macOS 13 or later on Apple Silicon for the desktop app. Linux and Windows builds exist, but macOS is the main development platform.
- [Bun](https://bun.sh). The repository pins no version; use a current release.
- An authenticated Claude Code CLI (`claude`). The Codex CLI (`codex`) is optional.
- Optional: Rust (`cargo`) for the resource monitor and CMake with a C++ toolchain for the voice helper. Dev runs without them, and a release build needs both (see [Desktop artifacts](#desktop-artifacts)).

From the repository root:

```sh
git clone git@github.com:Ashton-Sidhu/solus.git
cd solus
bun install
cp .env.example .env   # optional: analytics, Google, GitHub, Atlassian and signing keys
bun run dev
```

`postinstall` downloads Electron, rebuilds native modules for it, and on macOS ad-hoc signs the development `Electron.app` with the Solus icon.

The OAuth client keys in `.env` are read when the bundle is built. Leave a key unset and that integration is unavailable; nothing else depends on it.

## Running dev servers

- `bun run dev` starts the Electron app with its embedded host through `electron-vite dev`. Output is appended to `dev-console.log`, and the server writes `dev.log` (see [Dev logs](../../AGENTS.md#dev-logs)). Renderer changes hot reload; main process and server changes need a restart.
- `bun run --cwd apps/client dev` serves the standalone web client on `0.0.0.0:5174`. There is no proxy: the client looks for a host on its own origin, then uses its saved hosts, and you add a host by address or pairing link.
- `bun run --cwd apps/site dev` serves the marketing site.
- Mobile: see [apps/mobile/README.md](../../apps/mobile/README.md). Run `bun run mobile:install` once, then `APP_VARIANT=development npx expo run:ios` (or `run:android`) from `apps/mobile`, and `npm run dev:client` for Metro after that. The dev build is `sh.solus.mobile.dev`; pair it with a dev host through the [`run-mobile` skill](../../.claude/skills/run-mobile/SKILL.md).
- **State.** In the main checkout, `bun run dev` is your personal instance on your real data: the host uses `~/.solus` and Electron uses the installed app's `userData`. The dev host migrates `~/.solus/solus.db` on start, so a dev build with a new migration can leave the database ahead of the installed app. In a linked worktree, or with `SOLUS_DEV_HOME` set, `bun run dev` is an isolated instance instead: the host's data goes in `<worktree>/.solus-dev/data` and Electron's `userData` in `.solus-dev/userdata`, seeded on first start (see Seeding; `--no-seed` skips), so several worktrees can run at once without touching your data.
- **Seeding.** Isolated instances work on a copy. An isolated `bun run dev` seeds `.solus-dev/data/solus.db`, and `bun run dev:headless` seeds `.solus-dev/headless/solus.db` (gitignored; `SOLUS_DEV_HOME` moves `.solus-dev`), each on first start, from a read-only snapshot of `~/.solus/solus.db` when it is at most 500 MB (`--no-seed` or `SOLUS_DEV_SEED=0` skips), and `bun run dev:seed` refreshes the headless copy after you stop it (delete `.solus-dev/data` to reseed the other) (`--source <db>` picks another database). The seed gives the copy its own host ID, keeps the live local user ID so the copied sessions stay yours, and clears what would act for the live host: queued and in-flight runs, automations and app schedules, webhooks, outboxes and delivery queues, task folders, paired devices, your other hosts, and vault items. Other settings, secrets, sign-ins, and `metrics.db` are not copied; the server migrates the copy on start. To start over, delete the copy's directory.
- **Ports.** The desktop host listens on 3001 and the standalone server on 3000; when the port is taken, the host tries the next one, so a dev app can run beside the installed app. `SOLUS_PORT` overrides both. Read the actual port from `server.lock` in the data directory. The host binds `127.0.0.1` unless `SOLUS_HOST` is set or remote access is on (`--remote-access off|private|any` or `SOLUS_REMOTE_ACCESS`).
- **Headless verification.** `bun run dev:headless` runs the standalone host and the web client without a build: it bundles the server from source with esbuild (under 2 seconds), seeds `.solus-dev/headless` (see Seeding), starts the host on a free port with `SOLUS_SECRET_STORE=file` and no LAN discovery, and serves `apps/client` from Vite with `SOLUS_DEV_HOST` set, so Vite proxies the host's paths from its own origin. It prints the URLs and writes them to `.solus-dev/headless.json`. The first start takes about 20 seconds while Vite compiles the workspace; then a page load takes about 4 seconds and client changes hot reload. It stops itself after 4 hours, because agents left instances running for days; run it again to continue with the same data. Drive it with the [`run-app` skill](../../.claude/skills/run-app/SKILL.md) in the Solus browser, and mint a pairing link for another client with `bun scripts/agent/pair.ts [--origin <url>]` (the CLI's `solus pair` needs a build). A built standalone server (`dist/main/standalone.js`, from `bun run build` or `bun run build:test` for mock backends) still runs the same way with its own `--data-dir`.
- **Sharing.** On boot the standalone server prints its address and a one-time pairing link (`<url>/pair#token=…`) with a code and a fingerprint. `solus pair [--data-dir PATH] [--tailscale] [--tailscale-serve-port N]` mints another; `--tailscale` also starts Tailscale HTTPS for the host. Never hardcode a host address in a client bundle; a remote browser must reach the host by its own address.
- **Resource monitor.** `bun run monitor:build` builds the Rust helper into `build/resource-monitor/bin`, where the dev app looks for it (`SOLUS_RESOURCE_MONITOR_PATH` overrides). Without it, dev starts without process telemetry. On Windows, Solus also needs it to match servers to their session and to end the processes that a stopped agent leaves. `bun run voice:build` builds the voice helper the same way.
- **Startup profiling.** `SOLUS_STARTUP_TRACE=1` prints `SOLUS_STARTUP` timing marks. `bun scripts/measure-startup.ts [--runs N] [--app PATH] [--fresh-data]` launches a packaged app (default `release/mac-arm64/Solus.app`) with a temporary `--user-data-dir` and reports its boot phases.
- **Web load benchmark.** `bun scripts/bench-web-load.ts label=<vite build dir> … [--profile slow|fast|local]` serves each build over throttled HTTP/2 in Playwright Chromium and WebKit and reports load medians.
- **Local observability.** `scripts/dev-observability/compose.yaml` runs Grafana otel-lgtm and an Alloy agent that tails `dev.log` and `dev-console.log`. Point the app at it with `OTEL_EXPORTER_OTLP_ENDPOINT`. Grafana takes port 3000, so give a standalone server another `SOLUS_PORT`.

### Replay provider

A dev host offers `Replay (dev)` ([replay-backend.ts](../../packages/server/src/execution/agents/replay/replay-backend.ts)), which streams recorded turns through the real session runtime and clients without calling a paid model. Each model is a scenario: an `.ndjson` file in [`replay/scenarios/`](../../packages/server/src/execution/agents/replay/scenarios/). `showcase` is listed first, and each prompt plays its next turn. The provider exists only when the app is not packaged and the host is not using `~/.solus` ([replay-gate.ts](../../packages/server/src/execution/agents/replay/replay-gate.ts)); replay history goes to `<data dir>/replay-sessions`.

To add a scenario, drop an `.ndjson` file into the scenarios folder, or derive one from a fixture in `tests/fixtures/replay` with `bun scripts/generate-replay-scenarios.ts` (`--check` reports stale files).

### Environment variables

| Variable | Effect |
| --- | --- |
| `SOLUS_DATA_DIR` | Host data directory (database, keys, settings) for the desktop app, the standalone server, the CLI, and tests |
| `SOLUS_DEV_HOME` | Where isolated dev instances keep their state (default `<checkout>/.solus-dev`); setting it also makes `bun run dev` isolated in the main checkout |
| `SOLUS_DEV_SEED=0` | Skips the first-start seed of an isolated instance |
| `SOLUS_DEV_HOST` | Host URL that the `apps/client` dev server proxies (set by `bun run dev:headless`) |
| `SOLUS_PORT`, `SOLUS_HOST` | Host port (`0` for any free port) and bind address |
| `SOLUS_REMOTE_ACCESS` | `off`, `private`, or `any` |
| `SOLUS_NO_LAN_DISCOVERY=1` | Turns off LAN discovery |
| `SOLUS_SECRET_STORE=file` | Keeps secrets in files instead of the OS keyring |
| `SOLUS_SKIP_ONBOARDING=1` | Skips onboarding (also `--skip-onboarding`) |
| `SOLUS_REQUIRE_AUTH=1` | Makes the desktop host require auth |
| `SOLUS_TEST_MODE=1` | End-to-end mode: no single-instance lock, no LAN discovery |
| `SOLUS_DEV_LOG` | Path of the NDJSON log (default `<cwd>/dev.log`) |
| `SOLUS_LOG_STDOUT=1` | Also logs to stdout |
| `SOLUS_STARTUP_TRACE=1` | Prints startup timing marks |
| `SOLUS_DB`, `SOLUS_TEST_DATABASE_URL` | Selects SQLite or Postgres for tests |
| `SOLUS_DEV_POLICY_PATH` | Device-management policy override (unpackaged only) |
| `SOLUS_CLOUD_URL` | Solus Cloud origin override |

## Checks

- Run `bun run check:changed` before pushing. It checks changed files against the merge base with `origin/main`, includes untracked files, and runs tracked sibling tests. Only diagnostics on changed lines count. Use `bun run check:changed <paths>` to limit the diff in a shared checkout.
- Run `bun run check <paths>` for files or folders. Lint, layout and surface rules, and TypeScript and Svelte diagnostics apply to those files. The compiler reads imports for type information. It skips diagnostics on dependencies and downstream consumers.
- A bare `bun run check` prints usage. Only `bun run check --all` requests the full workspace, including project-wide TypeScript, `svelte-check`, Knip, and generated API and SDK checks.
- `bun run test <files>`: unit tests with Bun (add `-t "<name>"` for large files). `bunfig.toml` roots tests in `tests/` and preloads `tests/preload.ts`, which gives each run a temporary data directory and log file and uses SQLite unless a test database URL is set.
- `bun run knip:check`: unused files, exports, and dependencies across the workspace. `bun run lint:mobile`: Oxlint over all of `apps/mobile` (`check` lints only the mobile files in scope).
- `bun run api:check` and `bun run sdk:check`: the generated OpenAPI documents and SDK match their sources (`bun run sdk:generate` updates both).
- End-to-end: Playwright in `tests/e2e/workflows` against the `dist/` output of `bun run build:test`. CI runs only tests tagged `@ci` (`bunx playwright test --grep @ci`). `bun run test:e2e` runs the test build and the whole suite; `test:e2e:ui`, `test:e2e:headed`, and `test:e2e:bg` (one worker) are variants.
- Mobile: `npm exec --yes --package=pnpm@12.14.0 -- pnpm run typecheck` from `apps/mobile`. `check` also type-checks `apps/mobile` when your diff touches it.
- Multiplayer and cloud: `bun run lab` runs real hosts, an in-process token issuer, a SQLite Solus API, and one scripted client per persona ([packages/lab/README.md](../../packages/lab/README.md)).

## Desktop artifacts

Unsigned local builds write to `release/`:

```sh
bun run dist         # macOS arm64 dmg and zip
bun run dist:dir     # macOS app folder only
bun run dist:linux   # x64 AppImage and deb
bun run dist:win     # x64 NSIS installer
```

`scripts/beforePack.js` builds the voice helper and the resource monitor for the target platform, so a release build needs CMake, a C++ toolchain, and Rust with the target installed (`rustup target add <arch>-apple-darwin`, `<arch>-unknown-linux-musl`, or `<arch>-pc-windows-msvc`). Build each platform on that platform; macOS can build its other architecture.

### Linux prerequisites

Install Rust stable, C/C++ build tools, CMake, and the Electron runtime libraries:

```sh
# Ubuntu / Debian
sudo apt-get install build-essential cmake libgtk-3-0 libnss3 libgbm1 libasound2 libsecret-1-0
```

### macOS prerequisites

Install the Xcode Command Line Tools (`xcode-select --install`), CMake, and Rust. Signed and notarized builds read `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` from `.env`; `scripts/sign-macos.js` signs with the hardened runtime and `resources/entitlements.mac.plist`. Pass `--config.mac.identity=null` to `electron-builder` to skip signing.

### Windows prerequisites

Install Rust, CMake, and Visual Studio Build Tools (**Desktop development with C++**), then add the Rust target:

```powershell
rustup target add x86_64-pc-windows-msvc
```

Release signing uses Azure Artifact Signing; see [Windows signing](windows-signing.md).
