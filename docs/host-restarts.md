# Planned host restarts

A host that stops only to be replaced, such as Solus Cloud during a release, tells
its clients so. The person does not see the restart.

## The host

When the record service stops (`SolusApiService.closeLiveTransport`, called on
`SIGTERM` by Solus Cloud's shutdown), the host socket closes each open socket with
the WebSocket close code `1012` (Service Restart, `HOST_SOCKET_CLOSE.restarting`).
A client that does not answer the close in one second is cut, so an upgraded socket
cannot hold the HTTP server open.

The close comes from whatever stops the old process. It does not depend on how the
release schedules the stop.

A desktop or standalone host that quits or rebinds still cuts its sockets. Its clients
treat that as a lost host, as before.

## The client

`client-core` does this for desktop, web, and mobile (`HostSupervisor`):

- After a `1012` close of a ready socket, the host stays `ready`. The client dials
  again within 0–500 ms (random, so clients do not all dial at once), then on the
  usual ladder.
- While the host is `ready`, nothing shows a reconnecting state, and the composer
  stays active. A call made in the gap, such as a prompt, waits in the transport's
  queue and goes on the new socket.
- Host facts are not cleared. The new process is a fresh server session, so they
  reload when the client connects.
- If the host does not answer within the grace (`UNREACHABLE_AFTER_MS`, 12 s from
  the close), it becomes `unreachable`, its session is lost, and queued calls fail.
  This is the same time and state as an unplanned drop.

Any other drop keeps its usual behavior: `reconnecting` for the grace, then
`unreachable`.

## Release order

Solus Cloud runs the record service built from the Solus commit in its
`release-inputs.json`. Release Solus first, and then pin that commit in Solus Cloud.
A client without this change treats a `1012` close as an ordinary drop. A host
without it cuts its sockets, as before.
