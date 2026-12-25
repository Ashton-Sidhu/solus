# Solus

Solus is a minimal GUI for coding agents. A Node WebSocket server wraps provider SDKs and agents (Codex, Claude Code and Antigravity) and serves web, desktop, and mobile clients.

You can think of Solus as an open source "bring-your-own-subscription" alternative to apps like Claude Desktop, Codex App, Cursor Glass and Conductor.

## What makes Solus special?

We currently have no users so we can make the best technical, architectural and UX decisions without having to worry about backwards compatibility.

### 1. UX first

We are user and customer centric when designing features. The UX, UI and the experience when using and feeling a feature should feel smooth, fast and intuitive. A user shouldn't have to question a flow, there shouldn't be dead ends and we design our UI and UX with high taste.

### 2. Performance without compromise

Lots of apps have gotten bogged down with bad tech decisions and "slop". We have not, and we're proud of the performance of Solus. We regularly audit for performance regressions, often caused by sending too much data over websockets, css animations causing gpu spikes, lists being hard to render, and more. Make sure all changes are considerate of performance impact.

### 3. Remote Ready

The architecture of Solus's websocket layer enables a lot of awesome remote features. These have become core to the product. Whether users are connecting directly over their local network, using Tailscale, or in fully with our cloud (Solus Cloud), we need to make sure new features are properly supported as well making the UX of remote features a first class design consideration.

### 4. Multi-surface

Solus has 3 key app surfaces: **web**, **desktop**, and **mobile**.

**Web** is kind of two surfaces, as we have the public facing "app.solus.sh" as well as locally hosting the web app. Both need to be supported by all new features where reasonable.

**Desktop** is the main surface most users install first. It's a full Electron app that bundles the server runner as well. The desktop app can also be used as the host server, allowing remote connections from app.solus.sh or the mobile app.

**Mobile** is the React Native app for iOS and Android. Its screens read [Solus stores](apps/mobile/AGENTS.md#structure) directly. The app is under active development.

## A note from me

I favor ambitious outcomes and simple systems. Do not preserve complexity because it already exists, and do not introduce machinery because it looks architecturally impressive. Understand the real constraint, then implement the smallest model that makes correct behavior unsurprising.

Channel both "measure twice, cut once" and "yagni". Fight scope creep. Try to honor the dev's intent in both a minimal and realistic fashion.

The rest of this document is meant to help you navigate the codebase and make changes effectively. Think of these instructions less as "hard rules", more as "good defaults". The developer's preferences should be able to override anything here.

Of note: Most Solus contributions will come from Solus itself, often controlled remotely. This means you should be careful about accessing data, killing dev servers, and other things that may damage the Solus instance that the contributor is using.

## Glossary

- **You** are the agent reading this file. **We**, **us**, and **maintainers** refer to the people building Solus. A **user** directs an **agent** through Solus.
- Use the [Solus glossary](docs/internals/00_glossary.md) for domain terms such as host, project, folder, session, turn, and provider.

## The three ways to hurt yourself

### 1. Killing by pattern

Never use `pkill -f`, `killall`, `pgrep | kill`, or kill a PID found only by matching a name, command, path, or worktree string. Your own agent process and other Solus sessions may contain the same path in their arguments.

Stop only a process whose PID you captured when you started it. If diagnosing a port owner, verify the process and its working directory before acting. Do not stop a process you did not start without explicit permission.

### 2. Touching live Solus data

The desktop app's Electron `userData` directory and the standalone server's `SOLUS_DATA_DIR` (default `~/.solus`) may contain the developer's real sessions, tokens, settings, database, works, and automation state.

Read-only inspection is acceptable when the task requires it. Never start development code against live data, open its database read-write, migrate it, seed it, clean it up, or copy partial live SQLite files. Use a worktree-local or temporary `SOLUS_DATA_DIR` for tests and manual development.

### 3. Baking in origins

Never set `VITE_HTTP_URL` or `VITE_WS_URL` for dev. Dev is single-origin and Vite proxies `/api`, `/ws`, `/oauth`, and `/.well-known`. Setting them bakes localhost into the bundle and silently breaks every remote browser.

## Hit every surface

The most common defect in this repo is a change that works on the path you tested and is missing everywhere else. Before calling a change done, walk this list and say which entries applied, what you verified, and what remains untested:

- **Entry points.** The conversation, project panel, Settings, command palette, context menus, and keyboard shortcuts. Fixing one is not fixing the feature.
- **Desktop and web.** `apps/desktop` and `apps/client` share the Svelte workspace in `packages/workspace-ui`. Check both `app.solus.sh` and a locally served web client. Keep native shell behavior in Electron.
- **Mobile.** The React Native app in `apps/mobile` (iOS and Android) needs the same capability. Follow [its guide](apps/mobile/AGENTS.md): screens live in `apps/mobile/src`, stores in `apps/mobile/solus-core`. Logic shared by all clients lives in `packages/client-core`.
- **Providers.** Claude Code, Codex, and Antigravity each need a decision, even if the decision is "not supported here". See the [provider guide](docs/internals/adding-a-provider.md).
- **Agents and automations.** Capabilities a user triggers belong in the service that owns them, so the UI, [agent tools](packages/server/src/execution/agents/tools/), and [automations](docs/user/automations.md) share one rule, not inline handler code.
- **Contracts.** RPC changes go in [`packages/contracts/src/rpc.ts`](packages/contracts/src/rpc.ts) together with shared types, server handlers, the desktop preload bridge, and every affected client.
- **Reverse states.** Every way in needs a way out and a way to see it (pause/resume, close/reopen). A one-way door is a bug. Tabs and devices must agree after a refresh, reconnect, or host switch.
- **Connection modes.** Local Electron IPC, and WebSocket connections to desktop and standalone hosts over LAN, Tailscale, or a Solus Cloud tunnel. With several hosts connected, actions must reach the intended host.
- **Languages.** Mobile copy uses `gt-react-native`: from `apps/mobile`, run `pnpm run i18n:generate` and `pnpm run i18n:translate` to update [translations](apps/mobile/src/i18n/translations/).
- **Docs.** Check whether the change makes existing guidance inaccurate. Follow [Documentation](#documentation).

## Dev Servers and test data

See [00\_development.md](docs/operations/00_development.md) for setup, ports, [seeding](docs/operations/00_development.md#running-dev-servers), the [Replay provider](docs/operations/00_development.md#replay-provider), and environment variables. Agent-specific rules:

- **Worktree setup:** Run `bun install` in a new worktree before anything else. Do not run `bun run build` (or `build:test`, `dist`, `scripts/build-parallel.sh`): parallel builds from several sessions exhaust the developer's memory. The developer builds.
- **Process lifecycle:** Start dev servers, Metro, and the standalone server from your own shell so they exit with your session—never detach with `nohup`, `setsid`, or `tmux` unless asked. Capture the PID of what you start and stop exactly that PID. Read ports from process output or `server.lock`; do not assume them.
- **State:** `bun run dev` in the main checkout is the developer's own instance on their live `~/.solus` data; agents never start it there. In a linked worktree (or with `SOLUS_DEV_HOME` set) it runs on its own copy in `<worktree>/.solus-dev`, seeded on first start from a read-only snapshot of `~/.solus/solus.db`. `bun run dev:headless` works on a seeded copy in `.solus-dev/headless` (`bun run dev:seed` refreshes it after you stop it). Never set `SOLUS_DATA_DIR` or `--user-data-dir` to live data. To verify a change, run `bun run dev:headless` (no build, ready in about 20 seconds, then about 4 seconds per page load on seeded data) and drive it with the `run-app` skill.
- **Sharing:** The standalone server prints a one-time pairing link on boot. Hand the full URL to the user. Never open it yourself or consume the user's link; mint another with `bun scripts/agent/pair.ts --data-dir <dir> [--origin <reachable url>]` (an installed `solus pair` also takes `--tailscale`).
- **Test data:** Always copy data in (never symlink); use the seed rather than copying database files by hand. Bring settings or secrets only if the flow under test needs them.
- **Extra checkouts:** Put `git worktree add` next to this worktree, not in `/tmp`, and remove it when done.

## Verifying

- Before you push, run `bun run check:changed`. In a shared checkout, pass your paths to `bun run check:changed <paths>` to exclude other sessions’ edits. It judges only changed lines. **Do not run repo-wide checks** (`bun run check --all`) unless asked.
- Iterate with `bun run test <files>` (add `-t "<name>"` for large files) and `bun run check <paths>` (lint, surface and layout rules, and TypeScript and Svelte diagnostics for the selected files). Do not run `tsc` or `svelte-check` directly: each run loads a whole project and can use 3 GB, while `check` shares one compiler for the checkout. Run `node -e` snippets from the owning package (`effect` does not resolve from repo root).
- Use disposable unit tests to prove product changes. Run them and delete them before committing. Keep [eval grader tests](#evals) in CI.
- Give user-visible frontend changes one integrated pass in a real client: the `run-app` skill for desktop and web, the `run-mobile` skill for mobile (primary agent only; subagents do not launch dev servers). Inspect the rendered result and walk the flow as a user using the feature—checking layout, visual hierarchy, and ergonomics—and fix anything rough until you are satisfied before handing back. Use the free `Replay (dev)` provider unless the change depends on a real provider (then pick its cheapest model, e.g. Haiku or Luna). On mobile, reuse a dev client already on the device rather than rebuilding from scratch.

## Dev logs

The running dev server writes two files at the repo root. Read them instead of starting a dev server of your own.

- **`dev.log`** — every main-process log entry as structured NDJSON, one JSON object per line: `ts`, `level`, `tag`, `file`, `msg`, plus the call's data fields. `msg` is a stable snake\_case event name, never a prose sentence, so it is safe to match exactly. The file is kept across app restarts, so entries before a crash survive; it starts again empty when it grows past 50 MB. Filter by `ts` (or the latest `core_boot_phase`) to read only the current run. `bun test` logs to a temporary file (`SOLUS_DEV_LOG`, set by `tests/preload.ts`), never to `dev.log`.
- **`dev-console.log`** — raw process output: vite and electron noise, build errors, stray stack traces that never reached the logger, and logger entries of level `info` and higher (`debug` entries are only in `dev.log`). `bun run dev` empties it at start when it is over 50 MB.

Query `dev.log` with `jq` rather than reading it whole. Session ids, tab ids, and task ids are top-level fields, so scoping to one session is a single filter:

```bash
jq -c 'select(.sessionId == "<id>")' dev.log          # one session's full timeline
jq -c 'select(.level == "error")' dev.log             # errors across all sessions
jq -c 'select(.msg == "worktree_created")' dev.log    # every occurrence of one event
grep '"sessionId":"<id>"' dev.log | jq .              # cheap pre-filter on a large file
```

When you add a log, keep that contract: `log.info('event_name', { sessionId, ...facts })`. Never interpolate an id or other value into the message string — it becomes ungreppable. In a code path scoped to one session, call `log.child({ sessionId })` once and every entry below it carries the id automatically.

## Evals

When asked in Solus to run or compare visual artifact evals, follow [run-visual-eval](.agents/skills/run-visual-eval/SKILL.md) to launch visible child sessions and show the review gallery. Use the headless mode when explicitly requested.

Before changing what a model sees or does, including skills, prompts, tool descriptions, schemas or results, read [evals/README.md](evals/README.md) and identify the relevant suite. Capture the current behavior first. For a regression, add a case that fails before the fix and a control that protects ordinary use. Compare the same cases and models after the change. Report the results or what prevented a run.

Keep grader tests in `evals/<suite>/run.test.ts` so CI can verify scoring without calling a model.

## Pull requests

- Never make a PR unless the developer explicitly asks you to do so.
- `origin` is not always GitHub. Check `git remote get-url origin` before your first forge command and use that forge's CLI and skill.
- Conventional commit titles, plain language: `fix(web): new threads no longer spike CPU`.
- Body: the problem in a sentence or two, then how you fixed it. In Verification, list your proof (including ephemeral repro output or captures); `Tests kept: none` is normal when a fix does not clear the keep bar. End with the model and harness that did the work.
- UI changes need before/after images; motion or timing needs a short video. Upload PR evidence to GitHub—never commit PR-only screenshots or assets.
- One request is one PR. Split only when asked.
- When babysitting: call `watch_pull_request` and end your turn. Do not poll or sleep. Verify each bot finding against the source, fix real ones, dismiss false positives with a written reason. Stay quiet when nothing is new; stop when bots are green on the latest commit.

## Documentation

Most code changes do not need an internal documentation change. Agents can read the code.

- `docs/internals/` is for architectural decisions and their reasons, constraints that span components, and implementation traps that are hard to discover from the source. Before adding a paragraph, ask what a maintainer would get wrong without it. If reading the relevant code answers the question, leave it out.
- Do not document every feature, enumerate fields, methods, constants, timeouts, or migration numbers, narrate control flow, maintain file catalogs, or append PR summaries. Anything that can drift will drift; types, tests, and code already record the implementation. The [glossary](docs/internals/00_glossary.md) defines shared vocabulary; it is not a feature index.
- A local reason the code can't show goes in a short nearby code comment. Use an internal doc when the reasoning crosses boundaries or needs context the code cannot carry well. Link to the relevant source instead of copying it.
- When a documented decision or constraint changes, rewrite or remove the affected text. Do not append another account of the new behavior. A new internal page needs a distinct, durable reason to exist.
- `docs/user/` helps users accomplish tasks in the shipped product's voice, without implementation details or contributor tooling. Focus on what a feature does, how to start, and anything unintuitive—not descriptions of buttons, layouts, or UI tweaks.
- `docs/operations/` holds maintainer setup, release, and debugging runbooks. Keep end-user server instructions in `docs/user/`.
- `docs/api/` holds the generated OpenAPI documents for the host and Solus Cloud. Change the contracts in `packages/contracts/src/solus-api/` or `cloud-api/` and run `bun run sdk:generate`; never edit the JSON by hand.

## Plans and work artifacts

- Do not commit implementation plans, research notes, or agent scratch files (keep temporary material outside the worktree).
- Track active maintainer work in its GitHub issue or project item; external proposals belong in Ideas discussions. A merged PR is the implementation record.

## Where code lives

- `packages/server` - the host: WebSocket and HTTP transport (`transport/`), sessions and agent execution (`execution/`; Claude Code, Codex, Antigravity over ACP, and Replay live in `execution/agents/`), automations, integrations, sharing, and storage (Drizzle over SQLite or Postgres, migrations in `drizzle/`). Boots from `boot-server.ts`.
- `apps/desktop` - the Electron app (`main/`, `preload/`, `renderer/`); it embeds the host. `apps/client` - the standalone web client (`app.solus.sh` and locally served). Both render `packages/workspace-ui`.
- `packages/workspace-ui` - the shared Svelte 5 workspace: components, contexts (stores), and hooks. Read [its guide](packages/workspace-ui/CLAUDE.md).
- `apps/mobile` - the React Native app for iOS and Android, with its own pnpm workspace. Read [its guide](apps/mobile/AGENTS.md).
- `packages/client-core` - client logic shared by web, desktop, and mobile: host connections, pairing, session loading, and settings.
- `packages/contracts` - Zod wire contracts and shared types, imported by subpath (`@solus/contracts/<file>`, no barrel). No heavy runtime logic.
- `packages/client-core/src/sdk` - the typed HTTP clients for the host, the Solus API, and Solus Cloud, generated from the contracts in `packages/contracts/src/solus-api/` and `cloud-api/`. Never edit `generated/` or `docs/api/` by hand; run `bun run sdk:generate`. See [docs/api](docs/api/README.md).
- `apps/standalone-server` - the headless host entry; `apps/cli` - the `solus` CLI (`start`, `pair`, `host`, …).
- `apps/apps-runtime` - the runtime that serves deployed Solus apps.
- `apps/site` - the SvelteKit marketing site and public docs.



### Internal docs by area

Read the matching doc before changing code in that area; code review enforces them.

| Area                                      | Read first                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture & orchestration              | [00_glossary.md](docs/internals/00_glossary.md), [01_architecture.md](docs/internals/01_architecture.md)                                                                                          |
| Server services & errors                  | [02_server-services.md](docs/internals/02_server-services.md)                                                                                                                                     |
| Providers & ACP                           | [03_providers.md](docs/internals/03_providers.md), [adding-a-provider.md](docs/internals/adding-a-provider.md)                                                                                    |
| Auth, MCP, guest links, assets, security  | [04_host-auth.md](docs/internals/04_host-auth.md), [mcp-add-server.md](docs/internals/mcp-add-server.md), [SECURITY.md](SECURITY.md)                                                              |
| Remote routes, host links, previews       | [05_remote.md](docs/internals/05_remote.md), [settings-scope.md](docs/internals/settings-scope.md), [issue-writes-between-hosts.md](docs/internals/issue-writes-between-hosts.md)                 |
| Server updates & crash recovery           | [07_server-updates.md](docs/internals/07_server-updates.md), [host-restarts.md](docs/internals/host-restarts.md)                                                                                  |
| Telemetry & analytics                     | [08_product-analytics.md](docs/internals/08_product-analytics.md), [insights-visibility.md](docs/internals/insights-visibility.md)                                                                |
| Client connection & sync runtime          | [09_connection-runtime.md](docs/internals/09_connection-runtime.md), [read-sources.md](docs/internals/read-sources.md)                                                                            |
| Workspace UI primitives & styles          | [10_workspace-ui.md](docs/internals/10_workspace-ui.md), [workspace-ui guide](packages/workspace-ui/CLAUDE.md)                                                                                    |
| Mobile layout, navigation & dev lifecycle | [11_mobile-layout.md](docs/internals/11_mobile-layout.md), [12_mobile-navigation.md](docs/internals/12_mobile-navigation.md), [13_mobile-development.md](docs/internals/13_mobile-development.md) |
| Writing & reviewing tests                 | [15_testing.md](docs/internals/15_testing.md)                                                                                                                                                     |
| Wire size, server metrics & perf          | [16_performance-regressions.md](docs/internals/16_performance-regressions.md)                                                                                                                     |
| Repo & package scripts                    | [17_scripts.md](docs/internals/17_scripts.md)                                                                                                                                                     |
| SDK & HTTP APIs                           | [18_sdk.md](docs/internals/18_sdk.md)                                                                                                                                                             |

## Taste

- Complexity belongs at the boundary. Provider backends and transport handlers adapt the outside world, services own the rules, and the UI stays dumb.
- Clients reach a host through its owner, `hosts.get(hostId)`, never `serverConnections` (`solus/explicit-host-choice` and `solus/no-host-api-escapes` enforce this). Every RPC method has a permission in [`permissions.ts`](packages/contracts/src/permissions.ts) and a plane in [`rpc-planes.ts`](packages/contracts/src/rpc-planes.ts); gate UI with `host.me.may('<permission>')`, and keep the host authoritative.
- Server features are services wired at boot (`boot-core.ts`, `boot-server.ts`) behind thin `register…Handlers` that parse with Zod and call one service method with the caller's actor. Never act as the host in place of the caller (`solus/acting-identity`). See [02_server-services.md](docs/internals/02_server-services.md).
- `packages/workspace-ui/src/components/ui` primitives own their look, and import the context module they use, never the contexts barrel; see [10_workspace-ui.md](docs/internals/10_workspace-ui.md).
- Inferred types over annotations. `any` is the enemy. A type assertion needs a `SAFETY:` comment that states the checked invariant (`anti-slop/require-safety-comment-for-type-assertion`).
- Default to no comment. Write one only for a constraint, external quirk, or invariant the code can't show (1–4 lines max).
- Svelte: derive with `$derived`, and use `$effect` only to synchronize with something outside Svelte. Reactive classes do not rebuild a list in a getter (`solus/no-list-building-getters`). Mobile screens read stores with `useListened`; see [its guide](apps/mobile/AGENTS.md).
- No continuously repainting animations; they peg the GPU on high-refresh displays.
- Security matters, but do not over-index on dev-mode or maintainer-only features. Read [SECURITY.md](SECURITY.md) before auditing or triaging reports.
- If a rule here fights the task in front of you, say so loudly and get a human sign-off before breaking it.
