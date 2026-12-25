# Planned host restarts

The desktop app and the standalone server can share a data directory. If a server already owns it, the app must verify and pair with that server. A pairing failure cannot justify opening a second writer on the same database.

A planned replacement has different consequences from a lost connection. During an update, avoid discarding host facts and queued calls on the first socket close. The [connection supervisor](../../packages/client-core/src/host-supervisor.ts) needs a bounded chance to reconnect. The replacement process is a fresh server session, so cached facts need refreshing once it answers.

[Restart recovery](../../packages/server/src/execution/sessions/restart-recovery.ts) must distinguish unfinished work from turns admitted by the new process. A user can resume a session before recovery starts. Replaying the older turn would run the request twice.
