# Connection runtime

Adapted from T3 Code's internal docs (MIT).

Web, desktop, and mobile share one connection stack per host in `packages/client-core`. [`WsTransport`](../../packages/client-core/src/ws-transport.ts) owns the socket and its requests, [`HostSupervisor`](../../packages/client-core/src/host-supervisor.ts) owns retries, and [`HostLink`](../../packages/client-core/src/host-link.ts) owns route choice, identity, and host facts. Platform code supplies storage, credentials, and lifecycle signals.

The desktop renderer reaches its embedded host over a loopback WebSocket like any other host. Electron IPC only hands it the port and owner token and adds native-only methods.

Desktop and web keep their connections in [`ServerConnections`](../../packages/client-core/src/server-connections.ts). Mobile keeps them in its own [`HostConnections`](../../apps/mobile/solus-core/features/hosts/host-connections.ts) on the same `HostLink`. A change to registry behavior must land in both.

## One transport retry owner

- The supervisor is the only owner of retries. A dial is a single attempt. Failures use jittered, capped backoff that resets after the host accepts. A host restart gets a quick, jittered redial. An auth or identity refusal stops retries until an explicit dial, such as signing in or pairing again.
- **Wake signals probe before they replace.** Returning to a page hidden for a while, or a mobile app returning from the background, probes the open socket. Only a failed probe replaces it, and a late probe answer keeps the socket if any traffic arrived meanwhile. A short return, or the network coming back on desktop and web, only skips the current backoff wait ([wake signals](../../packages/client-core/src/wake-signals.ts)).
- The socket's silence timer pauses while the page is hidden. Desktop does not listen for system resume: after sleep, a visibility change or the silence timeout finds a dead socket.
- Mobile JS timers stop in the background. Anything that must reach a host as the app backgrounds, such as the activity lease, is sent from the AppState event, not from a timer ([lifecycle](../../apps/mobile/solus-core/platform/expo.ts)).
- **The registry follows the host catalog.** The [catalog](../../packages/client-core/src/host-catalog.ts) joins the saved host list, the account directory, and this device's credentials. It drops a credential only after both the list and the directory answered and neither names the host. A failed or loading read never forgets a host. A removed host becomes `gone`, its calls fail with `HostGoneError`, and its caches are cleared.
- Catalog entries have their own ID; the desktop's embedded host is `LOCAL_SERVER_ID`. Resolve a host ID through the registry before comparing, or an action can miss the intended host.

## Credentials and socket lifetime

- The socket authenticates in its hello frame. A refused paired token is refreshed once. A refresh that cannot reach the host counts as a transient dial failure, not a refusal. A lasting account refusal blocks the host; a temporary one retries.
- The host ends a socket when its account grant expires. Before that, the client renews the grant in place on the same socket, so open conversations are not interrupted. A failed renewal retries until the grant expires; it does not close a healthy socket.

## Transport health and data freshness are separate

- A welcome is not enough. The connection is ready only after the host ID check passes; events that arrive earlier are held until then.
- During the grace period after a drop, the host still counts as available and calls wait in a queue. Once the grace ends, the host is `unreachable`: queued calls fail with `HostUnreachableError`, and new calls fail at once ([readiness](../../packages/client-core/src/host-readiness.ts)). A host waking or updating behind Solus Cloud gets a longer grace.
- **Event replay decides whether to reset.** The host keeps a short event log per client instance. A reconnect inside that window replays missed events and keeps every store as it is. Otherwise the transport fires `onReset`, stores reload their host data, and the session generation increments. An open conversation then asks the host to continue the running turn after the last event it applied, and loads its history again only when the host cannot. An async read captures the generation and drops its result if the generation changed.
- Session history is [cached on the device](../../packages/client-core/src/offline-cache.ts) per host. A cached page only [seeds an empty transcript](../../packages/workspace-ui/src/contexts/workspace/session-open-cache.ts); it never replaces messages already shown. Forgetting a host deletes its cache.

## Machines that are often offline

- A host measures its own uptime and reports `alwaysOn`. `false` marks a machine that is often offline, such as a laptop. [Balancing new sessions](../user/balancing-new-sessions.md) prefers other eligible machines. Treat an absent value as unknown, not as often offline.
- A stopped managed cloud machine is not dialed. It shows as not running until it starts.

## Requests, retries, and mutations

- On a drop or route switch, sent requests go back in the queue and are sent again after the next welcome. The host answers a repeated request ID from the same client instance with the first response. Those receipts live in host memory and expire soon after the reply. They cover a dropped socket, but not a host restart, a reloaded page, or a new transport.
- So an operation that must not run twice carries its own key: prompts carry a `clientPromptId`, cross-host work an exchange ID, and issue writes a [receipt](./issue-writes-between-hosts.md). See also [planned host restarts](./host-restarts.md).
- The [send outbox](../../packages/client-core/src/send-outbox.ts) keeps unsent prompts per host on the device and drains them when the host is ready. A lost or unreachable host keeps the entry. A removed host or a host error stops it until the user retries.
