---
name: run-app
description: Test Solus's web and desktop UI through the Solus browser against isolated, seeded development state. Use for browser verification, demos, screenshots, browser pairing recovery, and test fixtures. Use run-mobile for native mobile verification.
---

# Test Solus web and desktop

Use the Solus browser (the `browser_*` tools) for verification. Follow the
recovery steps below before declaring it unavailable. Switch to Playwright only
when those tools are absent; see [Without the Solus browser](#without-the-solus-browser).
For native mobile testing, use [run-mobile](../run-mobile/SKILL.md).

## Start the app

Reuse this task's healthy instance: `.solus-dev/headless.json` exists and its
`pid` is alive. Otherwise run `bun run dev:headless` from the repository root as
a background task and retain it. It needs no build: it bundles the standalone
host from source, serves the web client from Vite with hot reload, and is ready
in about 20 seconds. Read the actual URLs from `.solus-dev/headless.json` once
it prints `[dev:headless] ready`:

```bash
until test -f .solus-dev/headless.json; do sleep 0.2; done
jq -r .clientUrl .solus-dev/headless.json
```

Use the worktree's ignored `.solus-dev` state. Never run against `~/.solus` or
the desktop app's `userData`, and never set `VITE_HTTP_URL` or `VITE_WS_URL`.
Client and workspace changes hot reload; server changes need a restart of
`dev:headless` (about 20 seconds).

Test with meaningful project and session data: the first start seeds
`.solus-dev/headless/solus.db` from a read-only snapshot of your real database
([seeding](../../../docs/operations/00_development.md#running-dev-servers)); add
`--no-seed` for an empty one. Read
[references/sqlite-fixtures.md](references/sqlite-fixtures.md) only when
inspecting or seeding SQLite. Stop the instance before direct fixture writes.

## Drive agent turns for free

Do not spend a paid model to see a turn render. The host registers the
`Replay (dev)` provider, which replays recorded turns with simulated streaming
through the real session runtime and clients. Its models are scenarios:
`Showcase` covers thinking, a plan, tool calls, an Edit permission, and
markdown. Open the session settings chip in the composer, pick `Replay (dev)`,
then `Showcase`, and send any prompt; each prompt plays the scenario's next
turn ([Replay provider](../../../docs/operations/00_development.md#replay-provider)).
When the test needs real provider behavior, use that provider's cheapest model,
such as Haiku for Claude or Luna for Codex.

## Use the Solus browser

Call `browser_status`. If no page can be driven, call `browser_navigate` with
`action: "open"` and the client URL. Opening a page needs no user action.
Stop verification and explain the blocker only if the tools are absent or the
open action reports unavailable or fails.

Open the **client URL**, not the host URL. It proxies the host's paths from its
own origin, so the host trusts it as a loopback client and it connects without
pairing. Append `?skip-onboarding` on a fresh page. The first load compiles the
workspace, so wait for the composer before the first snapshot. Then use
`browser_snapshot` and `browser_act`, preferring snapshot refs over
coordinates. If a page shows the pairing screen, mint a fresh link with
`bun scripts/agent/pair.ts` and navigate to it. Keep using the same page.

## Verify and retain

Exercise the affected flow and capture the state that proves it works. Actually
look at the rendered result and think as a user using the feature—check layout,
visual hierarchy, alignment, and end-to-end flow—and iterate on anything that
feels awkward or unfinished until you are satisfied before handing back. Keep
the instance, state, and page available while the user inspects or iterates.
An assistant turn ending is not teardown. Subagents use the same instance; they
never start a competing one.

Logs: the host writes `.solus-dev/headless-host.log`, and main-process NDJSON
goes to `dev.log` (query it with the `jq` recipes in `AGENTS.md`).

At teardown, close the pages you opened, then stop only the runner you started:

```bash
kill "$(jq -r .pid .solus-dev/headless.json)"
```

It stops the host and Vite and removes `headless.json`. Never use `pkill`,
`killall`, or a PID found by name.

When sharing is requested, run `bun scripts/agent/pair.ts --origin <url>` with
an origin the other device can reach (a LAN or Tailscale address of this
machine and the host port), and give the user that fresh, complete URL without
opening it yourself. Keep other credentials out of screenshots, commits, and
replies.

## Without the Solus browser

When the `browser_*` tools are absent (a plain terminal session), drive the
same instance with Playwright. Write a short disposable script under
`.solus-local/` (gitignored; a script outside the repository resolves a
different Playwright) and run it with `URL=<client URL> bun <script>`:

```ts
import { openApp } from '../scripts/agent/open-app'

const { browser, page } = await openApp(process.env.URL ?? '')
try {
  await page.screenshot({ path: '.solus-local/artifacts/workspace.png', fullPage: true })
} finally {
  await browser.close()
}
```

Prefer role selectors (`page.locator('body').ariaSnapshot()` shows the names);
reusable patterns live in `tests/e2e/helpers/*.page.ts`. For video, pass
`{ videoDir: '.solus-local/artifacts/video' }` and close the context before
reading `page.video()?.path()`.

For window, tray, or IPC behavior that the web client cannot exercise, follow
`tests/e2e/fixtures/electron-app.ts` with Playwright `_electron.launch`,
`SOLUS_TEST_MODE=1`, a fresh `mkdtemp` `--user-data-dir`, and a
`SOLUS_DATA_DIR` inside that temporary directory.
