# Architecture

Adapted from T3 Code's internal docs (MIT).

Solus runs agents on the host that holds the files. Desktop, web, and mobile clients control that host over an authenticated WebSocket. A client must never substitute its own filesystem, provider credentials, or machine state for the host's. The desktop app can run a Solus server, but its renderer still reaches it the same way: it gets a loopback port and an owner token from the main process and [connects like any other client](../../packages/client-core/src/server-connection.ts).

## Ownership boundaries

- **Solus server (`packages/server`).** Owns provider processes, terminals, Git, worktrees, durable state, and project files. See [server services](./02_server-services.md).
- **Client core (`packages/client-core`).** Owns host connections, pairing, session loading, and settings logic for web, desktop, and mobile, so reconnect and multi-host behavior do not diverge. Clients supply platform services and UI. See [planned host restarts](./host-restarts.md) and [where to read a session](./read-sources.md).
- **Contracts (`packages/contracts`).** The typed wire boundary between clients and hosts that update independently. Authenticating a socket does not authorize every method on it: each RPC method is classified with a [permission](../../packages/contracts/src/permissions.ts) and a [plane](../../packages/contracts/src/rpc-planes.ts), and the type check fails until a new method has both.
- **Providers (`packages/server/src/execution/agents`).** Provider protocols and quirks stay behind an `AgentBackend` adapter so orchestration and clients see the same behavior across providers. See [adding a provider](./adding-a-provider.md).

## Settings ownership

A setting lives with whoever owns the data: device preferences in the client, host settings on their host. The client owns which hosts a Settings page targets. Opening Settings from a host-specific action must target that host, and an edit across several selected hosts must not report success on one that a policy locks. See [settings across hosts](./settings-scope.md).

## Requests and long-running work

An RPC reply means the host accepted the request, not that the work finished. A prompt answers with a disposition (`started`, `steered`, `queued`, or `duplicate`); the turn's progress and outcome reach the client as events for the sessions it watches. Never make a client wait on a reply for work that outlives it.

A client may resend a request after its socket drops. The [WebSocket transport](../../packages/server/src/transport/websocket.ts) answers a repeated request id from the same client instance with the first response, and prompts carry a `clientPromptId` so a resent prompt does not start a second turn. A host that restarts mid-turn must not replay work the new process already admitted; see [planned host restarts](./host-restarts.md).

## Turn completion

A turn settles when its provider run ends. Work after it, such as archiving the turn's files and updating kept folders, starts after the [turn is marked finished](../../packages/server/src/execution/sessions/run-lifecycle.ts) and must not keep the session looking active.

Session status is server-owned. The host [derives it](../../packages/server/src/execution/sessions/derived-status.ts) from the turn, pending input, rate-limit parking, queued prompts, and background work. Clients render the status the host sends rather than recomputing it from local clocks or caches.

## Desktop embedded host

In the desktop app the embedded Solus server runs in the Electron main process. The main window is created first; the server graph then loads through [dynamic imports](../../apps/desktop/src/main/embedded-host.ts) and boots, and background work is deferred. A static import of a heavy server module into main puts the host back on the window's startup path.

Because the host shares the main process, anything that blocks the host's event loop also freezes windows, menus, and IPC. If a standalone server already owns the data directory, the app [pairs with it](../../apps/desktop/src/main/running-host.ts) instead of booting a second writer.

See the [glossary](./00_glossary.md) for shared terms and the [development runbook](../operations/00_development.md) for setup and checks.
