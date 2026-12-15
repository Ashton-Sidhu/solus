# Planned host restarts

A host that stops only to be replaced, such as Solus Cloud during a release, tells
its clients so. The person does not see the restart.

## Desktop startup

With **Local host** on, the desktop app checks the server lock in the same
Solus data folder. If a personal server is running, the app verifies its signed
response on loopback and uses its actual port. The app pairs automatically and
keeps its session token in encrypted storage when available. If verification
or pairing fails, the app shows the connection error. It does not open a
second copy of the database.

The server still owns the sessions, automations and update process. Quitting
the app or turning off **Local host** leaves the server running. If the server
stops while the app is open, the app tries to reconnect. Restart the app to
check the data folder again after a change of port.

With no running server, the desktop app starts its own host. With **Local host**
off, it skips both steps. Web and mobile clients do not start a host.

## The host

When the record service stops (`SolusApiService.closeLiveTransport`, called on
`SIGTERM` by Solus Cloud's shutdown), the host socket closes each open socket with
the WebSocket close code `1012` (Service Restart, `HOST_SOCKET_CLOSE.restarting`).
A client that does not answer the close in one second is cut, so an upgraded socket
cannot hold the HTTP server open.

The close comes from whatever stops the old process. It does not depend on how the
release schedules the stop.

A standalone host that stops for a Solus update (`solus:stop-for-update` from its
supervisor) closes its sockets with `1012` too: the supervisor starts the new
version next. A cloud host supervisor sends `SIGUSR2` (`stop-for-update`) for a
deploy or rolling upgrade, which also closes open sockets with `1012`.

While a cloud host is paused for a deploy, waking from sleep, or booting a new
image, its Durable Object holds incoming `/ws` upgrades on a waiting socket
instead of blocking the handshake until the client times out. It sends
`{ t: 'host-state', state: 'updating' | 'waking', phase }` frames as the boot
moves forward, waits for `/health` on the container, and closes all waiting
sockets with `1012` as soon as the server is healthy.

While the new version starts and its supervisor has not confirmed it, the host
answers only `hostUpdateStatus`. It refuses each socket upgrade with `503`, as it
does each HTTP request, so no client starts a session that reads the host's facts
as missing.

A desktop or standalone host that quits or rebinds still cuts its sockets. Its clients
treat that as a lost host, as before.

### Interrupted turns

With **continue sessions after a host restart** on, a host that starts again
continues the turns that its last process did not finish (`RestartRecovery`). This
does not apply to a cloud machine.

- The desktop app continues them after its window mounts, together with the session
  index (`startBackgroundWork` in `boot-core.ts`). The first turn of a process can
  block the host for more than a second, and the window waits for the host. If no
  window mounts, the turns continue 10 seconds after the host is ready.
- A standalone or headless host continues them as soon as it listens.
- The host continues only the runs that were saved before it started. A turn that
  starts before the recovery is not an interrupted turn, and a new turn in an
  interrupted session replaces its recovery.

## The client

`client-core` does this for desktop, web, and mobile (`HostSupervisor`):

- After a `1012` close of a ready socket, the host stays `ready`. The client dials
  again within 0–500 ms (random, so clients do not all dial at once), then about
  once a second for two minutes (`RESTART_DIAL_WINDOW_MS`), then on the usual
  ladder. An update keeps a host down for tens of seconds; the ladder's waits of
  16 and 30 seconds would add as much again after it answers.
- When a cloud host's waiting socket sends `host-state`, the client stays out of
  `unreachable` for up to three minutes (`HOST_WAIT_GRACE_MS`), keeps cached host
  facts and queued calls alive, and shows `Updating` or `Waking` instead of
  `Offline`. When the waiting socket closes with `1012`, the client redials within
  0–500 ms and connects straight to the ready container.
- While the host is `ready`, nothing shows a reconnecting state, and the composer
  stays active. A call made in the gap, such as a prompt, waits in the transport's
  queue and goes on the new socket.
- Host facts are not cleared. The new process is a fresh server session, so they
  reload when the client connects.
- If the host does not answer within the grace (`UNREACHABLE_AFTER_MS`, 12 s from
  the close, or `HOST_WAIT_GRACE_MS` while a waiting socket stays open), it becomes
  `unreachable`, its session is lost, and queued calls fail.
  This is the same time and state as an unplanned drop.

Any other drop keeps its usual behavior: `reconnecting` for the grace, then
`unreachable`.

## Release order

Solus Cloud runs the record service built from the Solus commit in its
`release-inputs.json`. Release Solus first, and then pin that commit in Solus Cloud.
A client without this change treats a `1012` close as an ordinary drop. A host
without it cuts its sockets, as before.
