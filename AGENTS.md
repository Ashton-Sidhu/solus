# Solus — Operating Manual

Solus is a keyboard-first interface for coding agents across mobile, desktop, and web. The clients share a Node server that wraps agent runtimes, manages sessions and worktrees, and exposes the same typed RPC surface over local IPC and WebSockets.

Think of Solus as the place where a user coordinates agent work without leaving their flow: conversations, diffs, plans, tasks, pull requests, automations, and durable works all live in one focused workspace.

> **Before any codebase-wide search (Grep/Glob/Agent over the whole repo), read the Codebase Map below.** The map tells you which files to open. Search only after it points you to a region; never sweep the repository blind.

## Always talk in ASD-STE100 Simplified Technical English.

## What makes Solus special?

These are product constraints, not marketing copy. Preserve them as Solus evolves.

### 1. Flow first

Solus should disappear into the user's working rhythm. The interface is keyboard-first, fast to summon, and designed to keep the active prompt close at hand. A feature that is powerful but interrupts typing, steals focus, or makes routine actions feel ceremonial is not finished.

After a user clicks or completes an action, refocus the active input bar whenever the next natural step is typing.

### 2. Performance without compromise

Solus keeps many tabs and rich surfaces mounted at once: long transcripts, live diffs, editors, plans, and provider activity. Small reactive mistakes multiply quickly.

Treat renderer invalidation, transcript parsing, IPC payload size, WebSocket traffic, filesystem watchers, and continuous animation as performance-sensitive. Avoid rebuilding large state graphs for tiny updates. Do not add continuously repainting decoration. A dropped frame, delayed keystroke, or tab switch that gets slower over time is a product bug.

### 3. Local by default, remote ready

The desktop app can host Solus locally; the standalone server can run on another machine; and the web client can connect over the network. Remote operation is a core architecture constraint, not a later transport concern.

Do not assume the renderer and server share a process, filesystem view, origin, or host. Anything that crosses that boundary belongs in the RPC contract and must behave over both Electron IPC and WebSockets. Never bake a development origin or local path into client behavior.

A path from a client is not a real path. The renderer sends `~` when it does not know the working directory yet, and `spawn` reads that as a directory with that name. Resolve every agent working directory with `resolveHomePath` before it reaches a process; `solus/require-resolved-cwd` rejects the ones that are not resolved.

A path from a client is not a real path. The renderer sends `~` when it does not know the working directory yet, and `spawn` reads that as a directory with that name. Resolve every agent working directory with `resolveHomePath` before it reaches a process; `solus/require-resolved-cwd` rejects the ones that are not resolved.

### 4. Multi-surface

Solus has three primary client surfaces:

- **Desktop** — the macOS Electron app, including native window behavior, tray and global shortcuts, local IPC, and the ability to host the server.
- **Web** — the standalone client in `apps/client/`, served by the headless Solus server and connected through WebSockets. It has one layout, the wide workspace layout, on every device. A phone browser gets the same layout.
- **Mobile** — the native iOS and Android app in `apps/mobile/` (Expo and React Native), for controlling agent work remotely from a phone or tablet. It shares `@solus/contracts` and `@solus/client-core` with the other clients, but not the Svelte components.

The mobile app is Solus code. Its screens read the Solus stores in `apps/mobile/solus-core/` and render Solus types directly (see [Solus stores](apps/mobile/AGENTS.md#structure)). Follow `apps/mobile/AGENTS.md` and `.agents/skills/solus-mobile/SKILL.md`.

Phone UI belongs in `apps/mobile/` only. Do not add a phone layout, a phone shell, or a viewport-width switch between layouts to `apps/client/` or `packages/workspace-ui/`. Layout in those packages adapts to its container (`@container`) and to the pointer (`pointer-coarse:`), as the Product and UX rules say.

Every user-interface change must be implemented and verified across mobile, desktop, and web. The clients may use surface-appropriate interaction and navigation patterns, but they must expose the same product capability and state. A platform-specific exception requires an explicit product decision; it must not happen merely because one client was easier to update. Native shell behavior may remain platform-specific, but durable domain behavior generally may not be.

### 5. Multi-agent, one coherent workspace

Claude Code and Codex have different protocols, events, permissions, and lifecycle semantics. Solus should normalize those differences at the agent boundary so the rest of the product remains coherent. Provider-specific behavior must be intentional and visible, never an accidental leak into generic UI.

Sessions, tabs, worktrees, tasks, plans, reviews, automations, and works are related but distinct concepts. Keep their ownership clear. Do not turn the central session runtime into the default home for logic that belongs to a focused manager or feature.

## A note on taste

Favor ambitious outcomes and simple systems. Do not preserve complexity because it already exists, and do not introduce machinery because it looks architecturally impressive. Understand the real constraint, then implement the smallest model that makes correct behavior unsurprising.

Channel both “measure twice, cut once” and YAGNI:

- State assumptions before coding.
- Ask instead of guessing when a product or ownership decision is ambiguous.
- Push back when a smaller solution meets the actual need.
- Fight scope creep and avoid speculative abstractions.
- Honor the developer's intent in a minimal, realistic way.
- If a rule here conflicts with the task, surface the conflict and get human sign-off before breaking the rule.

Most Solus development happens from inside Solus. Be careful with processes, local data, active sessions, worktrees, and dev servers: the instance you damage may be the one the developer is using to direct you.

## Glossary

- **You** are the agent reading this file. **We**, **us**, and **maintainers** refer to the people building Solus. A **user** directs an **agent** through Solus.
- Use the [Solus glossary](docs/internals/00_glossary.md) for domain terms such as host, project, folder, session, turn, and provider.

## Rules — non-negotiable

1. **Think before coding.** State assumptions. Ask, don't guess. Push back when a simpler path exists. Stop when confused.
2. **Simplicity first.** Write the minimum code that solves the task. Nothing speculative. No abstraction for a single use.
3. **Surgical changes.** Touch only what the task needs. Do not refactor, improve, or restyle adjacent code. Match the existing style.
4. **Surface conflicts; don't average them.** If two patterns contradict, choose one based on recency, ownership, and tests; explain why and flag the other. Never blend incompatible patterns.
5. **Read before writing.** Read exports, immediate callers, shared types, and relevant utilities first. If you do not know why code is shaped a certain way, ask.
6. Agents may write only temporary unit tests for their own changes. Run them and delete them before handoff or commit. Do not write source comments. Preserve required license notices and functional directives. Leave generated and vendored comments intact.
7. **No pass-through wrappers.** Inline a function that only forwards arguments. A wrapper must earn its existence through validation, defaults, error handling, memoization, or a meaningfully narrower interface.
8. **Clean up after yourself.** Delete dead code and imports you orphan. Never use git to revert or discard work; other agents or the developer may own those changes. Never run `git stash` in any form — no exceptions.
9. **No blind repository sweeps.** Use the Codebase Map, open the named region, then make a narrow search.
10. **No surprise interactive verification.** Do not start a dev server, open a browser, or use computer control unless the developer explicitly asks or agrees. **Exception — the browser domain.** The `browser_*` tools are sanctioned infrastructure and are auto-allowed: opening a browser page on a discovered dev server, resizing it, snapshotting it, and driving it are ordinary verification, not a surprise. Starting the dev server itself is still not — Solus does not own those processes.
11. **No broad unknown records.** `Record<string, unknown>` is forbidden in authored code. Define the exact object shape with a domain-specific type. Do not replace it with `object`, `unknown`, a broad index signature, a type assertion, or a renamed loose alias. Do not edit generated files to satisfy this rule; run `bun run lint:types`.

## The three ways to hurt yourself

### 1. Killing by pattern

Never use `pkill -f`, `killall`, `pgrep | kill`, or kill a PID found only by matching a name, command, path, or worktree string. Your own agent process and other Solus sessions may contain the same path in their arguments.

Stop only a process whose PID you captured when you started it. If diagnosing a port owner, verify the process and its working directory before acting. Do not stop a process you did not start without explicit permission.

### 2. Touching live Solus data

The desktop app's Electron `userData` directory and the standalone server's `SOLUS_DATA_DIR` (default `~/.solus`) may contain the developer's real sessions, tokens, settings, database, works, and automation state.

Read-only inspection is acceptable when the task requires it. Never start development code against live data, open its database read-write, migrate it, seed it, clean it up, or copy partial live SQLite files. Use a worktree-local or temporary `SOLUS_DATA_DIR` for tests and manual development.

### 3. Assuming the client and host share a machine

The web client can load from `app.solus.sh` and run a session on a different host. Route requests through the session’s host API. Never hardcode localhost, ports, or origins in a client bundle. Resolve filesystem paths on the host and keep Electron IPC in the desktop bridge.

## Hit every surface

Before calling a change done, say which surfaces it affects, what you verified, and what remains untested.

- **Entry points.** Check the conversation, project panel, Settings, command palette, context menus, and keyboard shortcuts for other ways to trigger the same action.
- **Desktop and web.** `apps/desktop` and `apps/client` share the Svelte workspace in `packages/workspace-ui`. Check both `app.solus.sh` and locally served web clients. Keep native shell behavior in Electron.
- **Mobile.** Implement the same capability on iOS and Android in the React Native app. Follow [the mobile guide](apps/mobile/AGENTS.md) for screens in `apps/mobile/src` and stores in `apps/mobile/solus-core`. Put logic shared by all clients in `packages/client-core`.
- **Providers.** Check Claude Code, Codex, and Antigravity against the [provider guide](docs/internals/adding-a-provider.md). State any unsupported behavior for each affected adapter.
- **Agents and automations.** Keep shared operations in the service that owns them so the UI, [agent tools](packages/server/src/execution/agents/tools/), and [automations](docs/user/automations.md) use the same rules.
- **Contracts.** For RPC changes, update [methods and event topics](packages/contracts/src/rpc.ts), shared types, server handlers, the desktop preload bridge, and affected clients together.
- **Connection modes.** Check local Electron IPC and WebSocket connections to desktop and standalone hosts over LAN, Tailscale, or a Solus Cloud tunnel. With multiple hosts connected, verify that actions reach the intended host.
- **State and recovery.** Show the current state and the reverse action, such as pause and resume. Check that tabs and devices agree after a refresh, reconnect, or host switch.
- **Languages.** Use `gt-react-native` for mobile copy. From `apps/mobile`, use `pnpm run i18n:generate` and `pnpm run i18n:translate` to update [translations](apps/mobile/src/i18n/translations/).
- **Docs.** Update [user guides](docs/user/) for changed behavior, [internal docs](docs/internals/) for architectural decisions, and the [glossary](docs/internals/00_glossary.md) for new terms.

## Product and UX

- Brand: **clean, intuitive, premium.** Every UI decision should serve those qualities.
- Colors and shadows must work in **both light and dark mode**.
- Use Tailwind v4 utilities rather than CSS wherever practical.
- Use `text-workspace-chrome` for navigation, rails, action labels, and other workspace chrome. It is 14px on every display. Supporting text in the session sidebar (a row's project and host line) and the project panel use `text-chrome-dense` (12px, 14px on touch). Labels of project panel rows are 13px (14px on touch) at weight 400; input bar controls use weight 500. Both use 16px icons. Solus has one density: do not size type or geometry by the monitor. Users make the UI denser or roomier with zoom (`mod+plus` / `mod+minus`). Layout adapts to its container (`@container`) and to the pointer (`pointer-coarse:`), never to `screen.width`.
- The interface is **keyboard-first**. Every control must be keyboard-navigable. Add a shortcut where it materially improves a repeated action.
- Global shortcuts use `opt+shift+<key>`; sub-page shortcuts use `opt+<key>`.
- Preserve focus continuity. After an action, return focus to the active input when typing is the natural next step.
- Loading, empty, error, disabled, reconnecting, and stale states are part of the feature. A lying spinner or stale label is a correctness bug.
- Avoid perpetual animation and expensive blur/paint effects. Motion should be finite, purposeful, and respectful of reduced-motion preferences.

## Renderer architecture rules

- **Every feature is a folder.** Components live beside their feature, never at `components/` root. Promote a primitive to `components/ui/` only on the second unrelated importer.
- **Keep logic out of `.svelte`.** Parsing, math, formatting, and algorithms belong in a sibling `lib/*.ts` or `*.svelte.ts`. A `.svelte` file should contain markup and thin handlers.
- **Load external renderer data through stores.** Components must not call `window.solus.*` loaders directly when the result is durable domain state, shared by multiple surfaces, cacheable, refreshable, or provider-backed. Put that state and its stale-guard/cache logic in a colocated `*.store.svelte.ts` or the existing feature store (`tasks`, `prs`, `works`, and so on). Let components read store state and trigger store commands.
- Keep truly ephemeral interaction state local: modal drafts, one-off file-picker navigation, debounced autocomplete results, and single-use command actions do not require a store.
- **Keep Tailwind visible in markup.** Static utility lists belong inline on the element. Do not hide them in TypeScript constants or CSS variables merely to shorten markup. Extract only when the choice is real component state or shared by unrelated importers.
- Colocate feature utilities under that feature's `lib/`. Only cross-feature utilities belong in `packages/workspace-ui/src/lib/`.
- Flag files over 600 lines during review. Files over 1000 lines must be split.
- Use `SvelteMap` and `SvelteSet` for reactive maps and sets.
- Use `$effect` only when `$derived` genuinely cannot express the relationship.
- Give each `$effect` or `$effect.pre` one job. Track only the inputs that must trigger it, including reads inside called functions. Check visibility and readiness before reading expensive inputs. Derive the specific ID, count, or deadline when that is all the action needs. Use `untrack` only for incidental reads. Verify that changing unrelated state does not repeat the action and that changing a required input still does.

### Variable naming

- **Name meaning, not mechanism or history.** When a thing's purpose outgrows its name, rename it in the same change; let the compiler identify every call site.
- **Prefer plain roles over jargon.** Use `BaseContent`/`OverlayContent`, not names that require a glossary.
- **Do not abbreviate domain objects.** Use `panes`, not `av`; `session`, not `sess`. Conventional short names are fine within a few lines (`i`, `e`, `el`).
- **Use one name per concept everywhere.** Do not coin synonyms such as “split chat,” “pinned conversation,” and “secondary chat.” Plans lock vocabulary before implementation.
- **Qualify IDs and booleans.** Use `sourceTabId` or `focusedChatTabId`, not a bare `id` when several IDs are present. Booleans read as assertions: `hasResized`, `isBusy`, `secondaryOpen`.
- **Methods are commands; getters are answers.** `openSplitChat(tabId)`, `closeOverlay()`, `chatTabIn(slot)`.

### Svelte 5 performance: mounted tabs and modes

`ConversationPool` mounts the conversation on screen and the three most recent ones, hidden with `display: none`. An older one unmounts. Its `ConversationViewState` keeps what the reader opened and where they were, and its older history is released. UI state that must survive a tab switch belongs in that view state, not in component locals. Transcript turns are built one segment at a time (`TranscriptTurns`). Do not add a derivation that walks the whole transcript on every streamed token. Never spread `TabState` for a small update. `$state` proxies are deeply reactive per property; replacing the object invalidates every `$derived` that reads the tab across potentially hundreds of messages.

```ts
this.tabs[tabId] = { ...this.tabs[tabId], hasUnread: false } // BAD: invalidates the graph
this.tabs[tabId].hasUnread = false                            // GOOD: one property changes
```

Apply the same rule to arrays inside `$state`: mutate with `.push()`, `.splice()`, or an index rather than rebuilding with `.map()` or `[...array]`. Mutate a message in place instead of replacing the transcript. Memoize expensive per-item work such as `JSON.parse` in a `WeakMap` keyed by the item; bypass the cache while the item is still mutating (`toolStatus === 'running'`).

## Development safety

- `bun install` installs dependencies.
- **Never run `bun run build`.** It is also forbidden as `bun run build:test`, `bash scripts/build-parallel.sh`, or a direct `electron-vite build` / `vite build`. Each invocation starts two Rollup passes plus esbuild in parallel and uses several gigabytes. Multiple agent sessions build at the same time, exhaust the developer's memory, and push the machine into swap — including the Solus instance that directs you. The developer runs the build. Prove your change with focused tests instead.
- `bun run dev` starts the Electron/Vite development environment. Run it only when the developer explicitly requests interactive verification.
- If you start a process, capture its PID and stop exactly that PID when finished.
- Do not assume a printed port or URL is stable. Read the current process output.
- Use a worktree-local or temporary `SOLUS_DATA_DIR` for any standalone server you start.
- Do not point development builds at the live desktop `userData` directory or `~/.solus`.
- Do not open browser windows or use computer control without permission.
- For an explicitly requested isolated headless app run, follow `.claude/skills/run-app/SKILL.md`; subagents reuse the running instance rather than launching their own.
- Do not modify generated provider types by hand. Use the generator script when the task explicitly requires regenerated Codex types.

## Test data

An empty store is often a poor test, but live state is never test data.

- Prefer focused fixtures and temporary directories owned by the test.
- If a manual flow needs persistent state, seed a disposable `SOLUS_DATA_DIR`.
- Copy data into a sandbox; never symlink a sandbox to live state.
- A SQLite database must be copied consistently with its WAL/SHM state while the source is closed. When in doubt, create purpose-built fixture data instead.
- Never let test or development state flow back into the live Solus data directory.
- Do not use real tokens, OAuth credentials, provider secrets, or production analytics settings unless the developer explicitly asks for the relevant integration test.

## Verifying

Run any targeted typecheck, lint, or generator validation that owns the changed area.

Do not run the full Playwright suite, start a dev server, or perform browser/computer-use verification unless asked. User-visible frontend changes may receive one integrated pass after the implementation is complete and the developer has agreed to it.

Test a regression at the lowest layer that reproduces it. For a logic, data,
state, or protocol bug, show the test failing before the fix and passing after
it. For a purely visual fix, use before-and-after captures.

Real agent turns cost money. To watch a turn render, use the Replay (dev) provider (model `showcase`); use a real provider only when the change depends on its behavior, then its cheapest model. See `docs/replay-provider.md`.

## Dev logs

The running dev server writes two files at the repo root. Read them instead of starting a dev server of your own.

- **`dev.log`** — every main-process log entry as structured NDJSON, one JSON object per line: `ts`, `level`, `tag`, `file`, `msg`, plus the call's data fields. `msg` is a stable snake\_case event name, never a prose sentence, so it is safe to match exactly. The file is kept across app restarts, so entries before a crash survive; it starts again empty when it grows past 50 MB. Filter by `ts` (or the latest `core_boot_phase`) to read only the current run. `bun test` logs to a temporary file (`SOLUS_DEV_LOG`, set by `tests/preload.ts`), never to `dev.log`.
- **`dev-console.log`** — raw process output: vite and electron noise, build errors, and stray stack traces that never reached the logger.

Query `dev.log` with `jq` rather than reading it whole. Session ids, tab ids, and task ids are top-level fields, so scoping to one session is a single filter:

```bash
jq -c 'select(.sessionId == "<id>")' dev.log          # one session's full timeline
jq -c 'select(.level == "error")' dev.log             # errors across all sessions
jq -c 'select(.msg == "worktree_created")' dev.log    # every occurrence of one event
grep '"sessionId":"<id>"' dev.log | jq .              # cheap pre-filter on a large file
```

When you add a log, keep that contract: `log.info('event_name', { sessionId, ...facts })`. Never interpolate an id or other value into the message string — it becomes ungreppable. In a code path scoped to one session, call `log.child({ sessionId })` once and every entry below it carries the id automatically.

## Pull requests

- Never create or open a pull request unless the developer explicitly asks.
- Keep one concern per PR. If the description says “also,” consider splitting it.
- Use a conventional commit title in plain language, for example: `fix(sessions): keep host selection stable after reconnect`.
- In the body, explain the problem briefly, then how the change fixes it.
- Rebase onto the current target branch before opening a PR, but never rewrite or discard someone else's uncommitted work.
- UI changes should include before/after images; motion or timing changes should include a short recording.
- When responding to review, verify findings against the current source. Fix real issues and explain false positives rather than changing code to appease a bot.

## How Solus works

```text
renderer
  → workspace.apiFor(tabId) / serverConnections.apiFor(serverId) / primaryApi()
  → HostApi bound to one host
  → preload RPC envelope or web socket API
  → Electron IPC or WebSocket transport
  → SolusServer.handle()
  → domain handler
  → SessionRuntime or focused manager/service

events
  ← typed RPC topic broadcast
  ← transport
  ← eventsFor(serverId) / subscribeAllHosts(...)
  ← renderer store
  ← mounted client surfaces

client shell
  → localApi
  → native bridge or browser equivalent
```

The desktop preload in `apps/desktop/src/preload/index.ts` exposes the renderer-safe API. RPC methods and topics are declared in `packages/contracts/src/rpc.ts`. `packages/server/src/transport/server.ts` routes requests to one handler per domain under `packages/server/src/transport/handlers/`. The `SessionRuntime` in `packages/server/src/execution/session-runtime.ts` owns session and tab orchestration; focused managers own git, runs, tasks, automations, works, reviews, and other domains. `boot-server.ts` composes them for one process.

To add an RPC capability, update the shared contract, register the server handler, expose the preload method where desktop needs it, and update both transports/clients as applicable. Route renderer domain calls through `workspace.apiFor(tabId)`, `serverConnections.apiFor(serverId)`, or an explicit `primaryApi()` choice. Route events through `eventsFor(serverId)` or `subscribeAllHosts(...)`. Use `localApi` only for the client shell. Renderer components consume durable external state through stores rather than calling loaders directly. Run `bun run lint:hosts` to reject ambient access and API-widening casts.

## Codebase Map

**Read this before searching.** Locate the feature or region, open the named files, then use a narrow Grep.

### `apps/` — deployable entries

| Path                      | Owns                                                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `apps/desktop/`           | Electron main, preload, desktop renderer bootstrap, native windows, tray, shortcuts, and optional file handlers |
| `apps/standalone-server/` | Headless server process entry                                                                                   |
| `apps/client/`            | Standalone web client shell (one wide layout), service worker, and demo                                         |
| `apps/mobile/`            | Native iOS and Android app (Expo and React Native); phone and tablet UI lives here only                         |
| `apps/site/`              | SvelteKit and Cloudflare site                                                                                   |
| `apps/cli/`               | Installed command-line process                                                                                  |

### `packages/contracts/src/` — contracts shared across processes

- `types.ts` — broad shared domain surface.
- `rpc.ts` — RPC method and event-topic registry.
- `review.ts`, `task-types.ts`, `task-sources.ts`, `git-types.ts`, `providers.ts`, `browser-types.ts`, `claude-types.ts`, `projects.ts` (projects, member folders, session folders, the task folder, and `isTaskFolderPath`) — focused contracts.
- `solus-api/` and `cloud-api/` — the operations of the two HTTP APIs, from which the OpenAPI documents and the SDKs are generated (`docs/api/README.md`).
- `services.ts`, `service-runs.ts`, `run-output-schema.ts`, `public-address.ts` — outside services, their runs with the state that a host reports and the callback, the form of an `output.schema` that Solus takes, and the one check that an address is on the public internet.
- `model-profiles.json` — supported model profiles. The copy on `main` is the published list that hosts download daily; a model ships by merging it, not by a build (`docs/user/model-profiles.md`).

### `packages/server/src/` — server and backend

The server is grouped by responsibility. Data never imports Execution, Sync, or Transport; Sync and Execution use Data; Transport dispatches to them.

- `data/` — records, schemas, and domain rules with their persistence: `sessions/` (session records, transcript reads, history projection), `tasks/` (the host's copy of the tasks that GitHub and Jira own, the task sources with one adapter for each source kind under `sources/` and one for each provider under `providers/`, and the Solus attachments of a task; `docs/tasks.md`), `works/` (Folio), `automations/` (store and schedule), `insights/` (metrics tables, rollups, queries, field registry, `api-turns.ts`), `projects/` (the record of each project that this host keeps, in the table `codebases`: each repository one time, and a path only for a folder with no remote or a container; `codebase_checkouts` has the place of each repository on this host only; the newest `updatedAt` wins, and a delete is a tombstone), `personal-documents/` (each person's settings and signed-out agent profile list on this host), and `assets/`. `scope.ts` renders a `RecordScope` into a `WHERE` clause: every root record carries one canonical `organization_id` (`local` or an organization id, never changed), a read names its scope, a write names one organization.
- `execution/` — `session-runtime.ts` (the `SessionRuntime`: turn admission, Stop, and the wiring of the session owners), `agents/` (Claude and Codex adapters and the agent tools under `agents/tools/`; `folder-tools.ts` there is `attach_folder`), `sessions/` (the session owners — `run-scheduler.ts` (queue and provider switches), `rate-limit-park.ts`, `restart-recovery.ts`, `run-launcher.ts` (setup, launch, steering), `provider-events.ts` (backend events), `input-requests.ts`, `session-statuses.ts`, `session-watchers.ts`, `session-history.ts`, `provider-handoffs.ts`, `session-checkouts.ts` (the one working directory of a session), `session-folders.ts` (each other folder of a session: the member folders of its project and its attached folders, resolved at each turn start), `session-folder-attach.ts` (the attach rule and its card), `session-project-formation.ts` (the rules that give a session with no project the project of its project folder, make the project of a container, or make one from a second folder that was attached), `project-name.ts` (the short generated name of a project that Solus formed, and the naming setting), `session-task-folders.ts` (the task folder of a session), `prompt-dispatch.ts`, which read the live session maps on `SessionRuntime` — live-turn helpers such as pending input and titles, and `turn-organization.ts`: one-time organization assignment, the allowed-host policy, acting-user attribution, and, on a cloud machine, the rule that only a member of its one organization starts work and the Solus API's admission of a new organization session before its provider starts), `orchestration/`, `service-runs/` (the runs that an outside service starts through Solus Cloud, and the runs that a person starts through `/v1/runs` of the host's Solus API: `run-host.ts` makes the exchange of each run and starts or continues its session, `run-state.ts` reads the state of a run from its exchange, `service-runs.ts` claims the service runs on a timer and reports, `person-runs.ts` has the operations of the person runs, `run-admission.ts` checks each one, `run-workspace.ts` finds or moves its folder, `hosted-run.ts` follows one run as an exchange and gives its state, `run-followers.ts` gives it the events and the traces of its turns, `structured-output.ts` checks its object with `output.schema`, `run-outbox.ts` sends its latest state to Solus Cloud, `run-resources.ts` has the environment and tools of each open run in memory and says who can use the process of a session, `run-mcp-servers.ts` connects the servers of a service, and `notifications/machine-notices.ts` is the notice of a service machine that Solus Cloud will delete; its session facts are in `data/service-runs/`; the decisions are in `docs/internals/service-runs.md`, and the guide for a service is `docs/api/outside-services.md`), `seats/` (provider seats, and the agent profile: `agent-profile.ts` is the one owner that reads, applies, and pulls a person's files (`profile-files.ts`), registry skills, and MCP records), `automations/` (runner and scheduler), `observability/` (emitters, tracer, exporter), `person-settings.ts` (each person's settings on this host, in its database: written by their client while signed out, pulled from their account while signed in), and `rate-limits.ts`.
- `sync/` — the mirror log and sinks (`mirror/`; the transcript mirror is the one store for a reader that does not read a live host, and a session repository under `sessions/` is only for a host that continues a session), the outbox (`outbox/`; the writes to an issue of another host, each with its owner, `docs/internals/issue-writes-between-hosts.md`), runner delivery (one queue per organization and person, sent with that person's delegated token; the rows and turn diffs of a personal session go to its owner's own mirror scope, `data/sessions/mirror-scope.ts`), protocol, and intake, the Git storage layer (`git-storage/`: the storage policy of the Git process runner, the commit builder, the checked push, and the Cloudflare Artifacts and local Git providers that works, portable sessions, and app repositories share), `delegations.ts` (the tokens this host holds to act for a person in an organization: OAuth token exchange, refresh, and the API admission), and `remote-operations.ts` (the record operations of an organization run, answered by its Solus API).
- `transport/` — `server.ts` dispatch, `http.ts`, `websocket.ts`, one handler per domain under `handlers/`, `events/`, and the tunnel `uplink/`.
- `admission/` — principals (`recordScopeOf`, `organizationForNew`), access policy, auth tickets, access-token verification (`access-tokens.ts`), and signed tokens.
- `host/` — this host's settings, roles, API mode, its kind (`machine-kind.ts`: `personal`, or `cloud` when its registration names the one organization it works for, and a cloud machine stays one; `hasManagedCompute` there is the separate fact that the control plane operates its compute), `host-registration.ts` (the one enrollment of every machine, `enrollAtBoot`, and the `cloud-machine.json` record that keeps a cloud machine one), `boot-link-code.ts` (the `SOLUS_LINK_CODE` and `SOLUS_MACHINE_ADDRESS` of a machine that enrolls at boot, read once and removed from the environment), and `organizations.ts`, the control plane's answer about the organizations this host may deliver to and their policies.
- `files/` — the file finder, previews, browsing, and project folder helpers. `project-members.ts` reads the member folders of a project from this host's disk (the repositories inside a container root); they are not stored. `isContainer` there is the rule of a container.
- `boot-core.ts` and `boot-server.ts` — process composition.
- `integrations/` — MCP servers: records with personal ownership, the gateway, the host's OAuth flow over the shared protocol (`McpOAuth` in `contracts/src/integrations/oauth-protocol.ts`), and a person's connections on the host or in their account (`connections.ts` with its reconcile; the credentials themselves are read through the connection credentials, `connection-credentials/connection-credentials.ts`).
- `git/` — Git on a person's checkout. `git-process.ts` is the one Git process runner (launch, bare repository guard, metric, time limit, stop signal, streams, output limit, error); `exec.ts` is its project policy, and `sync/git-storage/` has its storage policy. `task-folders.ts` owns each change of a task folder (plan, create, add a repository, rename the branch, restore, remove), with its record in the host table `task_folders`.
- `review/`, `plans/`, `skills/`, `project-config/`, `providers/`, `browser/`, `sharing/`, `connection-credentials/` (the OAuth tokens and provider keys of connections and MCP servers, on this host or in the person's account), `vault/` (the credentials that the machine owner keeps for agents and apps), and `google/` — focused domains.
- `platform/` — injected host paths, opener, secrets, and operating-system behavior.

### `packages/client-core/src/` — transport-neutral client core

- Host connections, WebSocket transport, capabilities, pairing, registry, and session caches.
- `http-request.ts` — the one HTTP request client (token, time limit, abort signal, one retry after a 401). `sdk/` — the two generated SDKs, `sdk/solus-api` and `sdk/cloud-api`, through which every caller of the Solus API and Solus Cloud goes. Never build a `/v1/...` URL by hand and never edit `sdk/generated/`: change the contract and run `bun run sdk:generate` (`docs/api/README.md`).
- `document-sync.ts` — the one sync engine for a keyed account document; `settings-sync.ts` and `agent-profile-sync.ts` bind it to the personal settings and the agent profile.
- `host-facts.ts` — everything read about one host (capabilities, server info, machine facts, usage, voice model, tools), loaded once per server session and shared by every reader on desktop, web, and mobile.
- `host-personal-settings.ts` — a person's settings on their hosts, on desktop, web, and mobile: signed out, the home host is the source (`home-host-document.ts`, which the agent profile list uses too); signed in, every host takes the account's copy.
- `local-api.ts` owns client-local capabilities. It does not call Electron.

### `packages/workspace-ui/src/` — Svelte 5 workspace UI

- **Entry:** `App.svelte`. Desktop bootstrap is in `apps/desktop/src/renderer/main.ts`; the web client bootstrap is in `apps/client/src/main.ts`.
- **`contexts/`:** state stores and contexts.
  - `workspace.context.svelte.ts` — core tab/session workspace state; large and performance-sensitive.
  - `session-*` — session lifecycle, transcript, and events.
  - `workspace/run-location.ts` — the one owner of where a run works: its folder or clone and the host that holds it, and its project home. Read a run's location through its answers (`runHost`, `workingPlace`, `projectHome`) and change it with its commands (`solus/run-location-answers`).
  - `hosts/` — one reactive `Host` per host. A reader names the owner of the host it means: `hosts.get(runHost(run))` for a tab, `hosts.device` for this device, `hosts.runOn` for the Run on picker. Never keep one copy of a host fact that follows "the" host (`solus/explicit-host-choice`). An id this client does not know gives a `Host` whose `presence` is `gone`; its calls fail and nothing throws, so a reader needs no guard.
  - `app/host-settings.store` — the one copy of each host's settings record (`HostConfig`). Read a field with `configFor(serverId)` and save it with `update(serverId, patch)`; do not add a store for one field.
  - `prs/` — one `PullRequest` per pull request keeps its details and its checks. `checks` is the last result, also after a push, so compare its `headSha` (`checksPresentation`).
  - `account/account-sync.store` — the account's sync on this client: one owner for the settings and the agent profile engines.
  - `tasks/` — `tasks.store` (every task, by task key, merged from each host), `task-sources.store` (the task sources of each project), and the `Task` entity.
  - `projects/` — `projectsStore`, the one store of projects on desktop and web. `projects` are the saved projects; `items` are the projects of the Projects place and the picker: the saved projects, the shared projects of the person's organization (`sharedProjectDirectory`), and the folders that no project holds, with Your projects (`pinnedProjectIds`). Its base class `ProjectCopies` (`project-copies.svelte.ts`) joins the copies of the connected hosts, sends each host the newest one, and has the member folders that each host reads from its disk. `foldersStore` has the folder list of each host. `project-rules.ts` gives it the rule "a container root is not in a folder list", and gives the session sidebar store the project of an id.
  - `mcp/` — `mcpStore` (in `index.ts`), the one owner of MCP state on desktop and web: `integrations` (`integrations.store`, with the sign-ins and added accounts in `integration-sign-ins`), `prompts` and `resources` (`host-project-lists`), and `tasks` and `watches` (`session-host-records`); `mcp-found` is the found servers of one MCP page. Import it from `contexts/mcp`; the first screen does not load it. Only `resourceAttachments` (the composer's resource chips) is in the barrel.
  - `works.store`, `automations.store`, `prs.store`, `browser.store`, `git-status.store`, `plan.store`, `settings.context`, `toast.store` — feature state.
- **`lib/`:** cross-feature utilities for diffs, git actions, keybindings, highlighting, changed files, context usage, and input focus.
- **`hooks/`:** renderer integration hooks such as `agentEvents.svelte.ts`.

### `packages/workspace-ui/src/components/<feature>/`

| Feature                                                                | Owns                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conversation/`                                                        | Message stream, permission/question/rate-limit cards, and minimap                                                                                                                                                                                                                                                                                                            |
| `session/`                                                             | Session sidebar, picker, and preview                                                                                                                                                                                                                                                                                                                                         |
| `input/`                                                               | Input bar, slash commands, attachments, dictation, and waveform                                                                                                                                                                                                                                                                                                              |
| `layout/`                                                              | Workspace layout, tab strip, action orb, side panel, workspace body, and new-tab home                                                                                                                                                                                                                                                                                        |
| `project-panel/`                                                       | Environment (with the folders of the session), Git (with its repositories), goal, agents, and webhooks sections plus usage meters; the person chooses which show (`docs/project-panel.md`)                                                                                                                                                                                                                                             |
| `diff/`                                                                | Diff panel/stream, file tree, comments, and find bar                                                                                                                                                                                                                                                                                                                         |
| `editor/`                                                              | Tiptap document editor and extensions                                                                                                                                                                                                                                                                                                                                        |
| `tasks/`                                                               | Tasks page (list and board), task source setup (`sources/`), composer, and task page (`task-page/`); `docs/tasks.md`                                                                                                                                                                                                                                                         |
| `plan/`                                                                | Plan gallery, modal, cards, and comments                                                                                                                                                                                                                                                                                                                                     |
| `automations/`                                                         | Automation builder and page                                                                                                                                                                                                                                                                                                                                                  |
| `work/`, `artifact/`, `document-shell/`, `document-modal/`             | Works and document surfaces                                                                                                                                                                                                                                                                                                                                                  |
| `prs/`, `pr-review/`, `review/`                                        | PR list, review pane, and review guide                                                                                                                                                                                                                                                                                                                                       |
| `settings/`                                                            | General, projects, tools, skills, voice, review, connections, git providers, and keybindings                                                                                                                                                                                                                                                                                 |
| `browser/`                                                             | Browser pane (one tab per page), new-page search, toolbar, viewport chip and its preset picker, stage, the app-root native webview layer, the streamed canvas surface for clients that cannot host a webview, the annotation bar that turns marks into a prompt, the capture control that files evidence on a task or pull request, and the snapshot card an agent's capture lands in |
| `projects/`                                                            | The Projects place: the project list (a `ListPage`), the project badge and its editor, the project panel beside it (folders, shared setup, sharing), and the New project dialog |
| `media/`                                                               | `Media`, the one image and video component of Markdown on every surface (replies, pull requests, issues, guides). `lib/media-source.svelte.ts` finds the address of a link; a click opens `files/MediaFileModal`. `MediaViewerBar` is the control bar of that viewer and of the composer image preview (`input/DraftImagePreview`). The document editor shows an image with `editor/DocumentImageNodeView` over the same source |
| `pickers/`, `command-palette/`, `files/`, `comments/`, `connections/`  | Focused interaction surfaces                                                                                                                                                                                                                                                                                                                                                 |
| `ui/`                                                                  | Shared primitives such as Button, Input, Dropdown, Pane, CodeBlock, and DatePicker                                                                                                                                                                                                                                                                                           |

### Other top-level regions

- `tests/e2e/` — integrated Playwright setup and tests. CI runs only the tests with the `@ci` tag; add the tag to a test when it passes there.
- `scripts/` — build, packaging, generation, and development utilities.
- `packaging/` and `resources/` — distribution metadata and app assets.

## Final change checklist

Before reporting completion:

- [ ] The change solves only the requested problem.
- [ ] Exports, immediate callers, shared contracts, and relevant stores were read first.
- [ ] The UI change is implemented across mobile, desktop, and web, or an explicit

  platform exception was approved and documented.
- [ ] Provider and connection coverage was checked against [Hit every surface](#hit-every-surface).
- [ ] Loading, error, reverse, reconnect, and stale states were considered.
- [ ] No large reactive object or transcript was rebuilt for a small update.
- [ ] No live Solus data or unrelated process was modified.
- [ ] All temporary unit tests were deleted.
- [ ] Focused tests and any targeted lint or typecheck for the changed area pass. Do not

  run `bun run build`; the developer does that.
- [ ] User-visible or architectural docs were updated when applicable.
- [ ] The final response states what changed, how it was verified, and any surface that

  was intentionally unsupported or not exercised.
