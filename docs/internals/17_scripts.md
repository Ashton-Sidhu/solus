# Scripts

Adapted from T3 Code's internal docs (MIT).

Repository scripts are TypeScript files that Bun runs directly (`bun scripts/<name>.ts`), with no compile step. For the commands themselves, see [Development](../operations/00_development.md). This page covers how to write a script and what a script must not break.

## Where scripts live

- The root [`package.json`](../../package.json) aliases the commands people run routinely: dev, check, test, build, and generate. A one-off tool, such as a benchmark, a measurement, or a proof, runs by path and gets no alias.
- [Evals](../../evals/README.md) owns its suite commands and offline grader tests. Other workspace packages have only a `check` (TypeScript), plus `dev` and `build` in `apps/client` and `apps/site`. `apps/mobile` is its own pnpm workspace with its own scripts.
- [`scripts/agent`](../../scripts/agent) holds helpers that agents call against a running dev host, such as minting a pairing link.
- Shell is only for thin process wrappers such as [`dev.sh`](../../scripts/dev.sh). The `.js` files are electron-builder hooks that the `build` config in `package.json` loads. [`install.sh`](../../scripts/install.sh) and `install.ps1` install a released server on a machine that has no Bun.

## Rules

- **Reuse product code.** Import workspace packages by subpath instead of reimplementing a protocol. [`pair.ts`](../../scripts/agent/pair.ts) signs its request with `@solus/contracts/admin-auth`, as the CLI does.
- **Parse what you read.** Validate JSON from disk or the network with Zod, as `pair.ts` and [`dev-headless.ts`](../../scripts/dev-headless.ts) do with `server.lock`.
- **Guard importable scripts.** A script that another script imports runs its work only `if (import.meta.main)`. [`package-server.ts`](../../scripts/package-server.ts) is imported by other scripts such as `dev-headless.ts`; without the guard, importing it would package a server.
- **Own your processes.** Keep the child processes you spawn and stop exactly those on exit and on signals, as `dev-headless.ts` and the Lab do. Never find a process by name. Report the ports and URLs you actually got, or write them to a state file (`.solus-dev/headless.json`); do not assume them.
- **Never touch live data.** A script takes its data directory from `SOLUS_DATA_DIR` or `--data-dir` and defaults to `.solus-dev` or a temporary directory, never `~/.solus`. The one exception is `bun run dev` in the main checkout, which is the developer's own instance on their live data; `scripts/dev.sh` tells it apart from a linked worktree by comparing `git rev-parse --git-dir` with `--git-common-dir`. Live data is read-only: [`seed-dev-db.ts`](../../scripts/seed-dev-db.ts) snapshots the live database through a read-only connection, and refuses a live destination or a running dev server.
- **Speak `check`'s format.** A script that [`check.ts`](../../scripts/check.ts) runs prints each problem as `path:line — message` and exits non-zero. `check:changed` parses those lines to judge only the lines you changed; any other output shows up only as a raw failure.
- **Same lint as product code.** Oxlint checks `scripts/` with the product rules, and knip treats every script as an entry.

## Traps

- **Scoped checks share one TypeScript service per checkout.** Each request replaces the root files and checks the contents of imports for edits. Keeping every previous root would gradually turn a per-file check into a workspace check. The service exits after a minute without clients. The checker and Vite use the same direct Lucide imports so resolving one icon skips the rest of the catalogue.

- **New tables and the dev seed.** `seed-dev-db.ts` empties the tables whose rows would make a dev copy act for the live host (runs, schedules, outboxes, pending session archives, paired devices, other hosts, the vault), and rewrites every column whose name ends in `host_id` to the dev host's ID. Add a new table of that kind to its list, and name a column that stores a host ID `…host_id`. Otherwise a seeded dev app resumes or delivers work as the live host.
- **Dev data.** Seeded copies live in `.solus-dev/data` (an isolated `bun run dev`) and `.solus-dev/headless` (`bun run dev:headless`); each is seeded only when it has no database, and `bun run dev:seed` refreshes only the headless one.
- **Builds belong to the developer.** `build`, `build:test`, and `dist*` run parallel bundles that exhaust memory when several sessions run them, so agents do not (see [AGENTS.md](../../AGENTS.md#dev-servers-and-test-data)). `dev:headless` and `bun lab build` bundle the server with esbuild instead.
- **API documents.** Scoped checks skip generation. Run `bun run api:check` and `bun run sdk:check` when changing their inputs. See [SDK](18_sdk.md#traps).
