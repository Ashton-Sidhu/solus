---
name: run-mobile
description: Test the Solus iOS and Android app through the Solus Devices pane and its returned agent-device command. Use for mobile verification, dev-client builds, Metro launch, and mobile pairing against isolated, seeded development state.
---

# Test Solus mobile

## Open the device

Call `device_list`, then `device_open` with the selected host and device IDs.
Solus boots the device and shows its live stream in the Devices pane. Follow
its returned instructions, using the exact agent-device command and all of its
target flags on every operation. Use `device_screenshot` to inspect the screen.

If the device tools or the selected device are unavailable, report the reason
`device_list` gives and stop verification. Do not install or switch to another
automation system.

## Use an isolated backend

Reuse this task's healthy backend: `.solus-dev/headless.json` exists and its
`pid` is alive. Otherwise run `bun run dev:headless` from the repository root
as a background task, retain it, and read the host port from `hostUrl` in
`.solus-dev/headless.json`. Use the worktree's ignored `.solus-dev` state.
Never run against `~/.solus`. The Solus browser is not required for this
workflow.

Test with meaningful project and session data; the backend is seeded from a
read-only snapshot of your real database. Read the shared
[SQLite fixture reference](../run-app/references/sqlite-fixtures.md) only when
inspecting or seeding SQLite. Stop the backend before fixture writes.

## Launch Solus Dev

The development variant is `sh.solus.mobile.dev` with the `solus-dev` scheme.
From the checkout being tested, run `bun run mobile:install` once to install the
native workspace's own pnpm dependencies.

Reuse a dev client already on the device when the native layer has not changed
since it was built (native dependencies in `apps/mobile/package.json`,
`apps/mobile/modules/`, `apps/mobile/plugins/`, `app.config.ts`). Otherwise
build it once from `apps/mobile`; this regenerates the ignored `ios/` or
`android/` folder, builds, and installs (5–15 minutes, longer cold):

```bash
npm run ios:dev -- --device <device-id>
npm run android:dev -- --device <device-id>
```

For a build you made elsewhere, install it with `device_install`. Mobile
verification includes that step unless the user prohibits it.

Start `npm run dev:client` from `apps/mobile`, or reuse a healthy Metro
belonging to this checkout. Open its printed development-client URL with
agent-device `open sh.solus.mobile.dev <url>` and all returned target flags.
The device must be able to reach both Metro and the isolated backend.

## Pair and verify

Use the helper from the repository root, with the returned executable in
`agent_device_command` and the target flags in the Bash array
`agent_device_target_args`:

```bash
.claude/skills/run-mobile/scripts/pair-client.sh \
  .solus-dev/headless <device-reachable-host-origin> \
  "$agent_device_command" "${agent_device_target_args[@]}"
```

It mints a fresh pairing link (`scripts/agent/pair.ts`) and opens Solus Dev's
Add host route with it, which connects on its own in a development build. For
a backend on the device host, use `http://127.0.0.1:<host-port>` on iOS
Simulator or `http://10.0.2.2:<host-port>` on Android Emulator. For a physical
device, use this machine's LAN or Tailscale address; check that `server.lock`
in the data directory shows the host listening on `0.0.0.0`.

Confirm the intended projects appear, exercise the affected flow, and capture
evidence. Use the free `Replay (dev)` provider for agent turns; the session
settings picker offers it on mobile too. Actually inspect the screenshots
(`device_screenshot`) as a user using the feature—check layout, visual
hierarchy, touch ergonomics, and flow—and iterate on anything that feels off
until you are satisfied before handing back. Retain the app and environment
while iterating. At teardown, remove the disposable host connection, call
`device_close`, and stop only your backend and Metro processes, by the PIDs you
started.
