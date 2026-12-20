# Server updates

Adapted from T3 Code's internal docs (MIT).

This page covers remote updates of a packaged standalone host and the runs a restart interrupts. For the user's view, see [Update Solus](../user/host-updates.md). For how clients ride out the restart, see [Planned host restarts](host-restarts.md).

## Supervisor ownership and compatibility

`solus start` (also `solus-server`, and what the systemd, launchd, or Windows service runs) is a [supervisor](../../apps/cli/src/lib/server-supervisor.ts). It runs the server as a child process with an IPC channel. Only the supervisor writes the update record, the `current` version link, and the data snapshot. The server asks for an update with the [supervisor messages](../../packages/contracts/src/server-update.ts) and never touches those files. A server without a supervisor, such as the desktop app or a dev checkout, reports updates as unsupported.

An update replaces the child and moves `current`, but the supervisor process keeps running its old code until the service restarts. So:

- A new server must speak the previous supervisor's messages. Changing a message breaks the next update on every running host.
- A release's `server-release.json` carries `SERVER_UPDATE_PROTOCOL`, and the running supervisor parses it against its own value. A protocol bump fails the update on every host with an older supervisor. Keep messages compatible instead.
- The manifest's `storage` hash is recorded but not checked. Migration safety rests on the rollback snapshot.

The supervisor [stages a release](../../apps/cli/src/lib/server-release.ts) before it reports `waiting`: it downloads the exact version, checks the archive against `SHA256SUMS`, checks the manifest, and runs the bundled Node. The server can ask it to stage a version early, so the download is already done when the user installs.

## Drain, snapshot, and commit

1. [`ServerUpdate`](../../apps/cli/src/lib/server-update.ts) writes `update.json` in the runtime directory through a temp file, `fsync`, and rename on every phase change. If a supervisor starts and finds an active record, the update was interrupted. It restores the snapshot, reactivates the previous version, and marks the update failed.
2. The host drains instead of interrupting work. While an update is `waiting`, [`RemoteUpdateService`](../../packages/server/src/updates/remote-update-service.ts) blocks new user turns and pauses automations, and it reports `drained` only when the `hasWork` check in [`boot-server.ts`](../../packages/server/src/boot-server.ts) is false. Agent prompts still pass while work remains, so a parent can finish with its children. A new kind of long-running work that `hasWork` does not count will be cut off by the restart.
3. The [snapshot](../../apps/cli/src/lib/update-data.ts) copies the whole data directory except logs, models, downloaded agent releases, and the Chrome for Testing download. Rollback covers every other file, not only the databases. The update fails before stopping anything if the copy will not fit on disk. A WAL database's main file is copied under a read transaction while the old server still runs, and its WAL is copied after the server exits. The runtime and data directories must not contain each other.
4. The new server starts as a trial. It sends `solus:ready` after `bootCore` returns, so migrations have run and HTTP is bound. Until the supervisor confirms that version, the trial refuses every RPC except `hostUpdateStatus` ([`server.ts`](../../packages/server/src/transport/server.ts)). Only RPC is gated: background work that boot starts runs during the trial, and a rollback discards what it wrote.
5. A trial that exits, times out, or reports another version is killed. The supervisor restores the snapshot, reactivates the old version, removes the new one, and starts the old server.

Restore copies the snapshot beside the data directory and renames it into place, moving the skipped folders across. A process that still holds the old files open is not stopped by this, so recovery refuses to restore while the PID in the old server's `server.lock` is alive.

## Client acknowledgement

An accepted `hostInstallUpdate` only starts an operation. The supervisor hands the current operation to each child it starts, so after reconnecting a client reads `hostUpdateStatus` and matches the operation ID to see success or rollback ([`host-updater.svelte.ts`](../../packages/workspace-ui/src/contexts/updates/host-updater.svelte.ts)). `solus update` polls the same way ([`remote-update-client.ts`](../../apps/cli/src/lib/remote-update-client.ts)).

The desktop app updates through `electron-updater` and does not install on quit. **Restart to update** shuts the embedded host down without draining, so its runs go through recovery on the next start.

## Recovering interrupted runs

- [`RestartRecovery`](../../packages/server/src/execution/sessions/restart-recovery.ts) records each run that the host owner or the host itself starts in the `runs` table and tracks its state and running background tools. Automation runs, delegated runs, organization work, and cloud machines are not recorded. The host setting `continueSessionsAfterHostRestart` turns recovery off.
- A status change during shutdown does not remove the record, so a run ended by the host's own shutdown stays recoverable. A user stop removes it.
- Recovery queues a continuation instead of replaying the turn. A run that never started resends its prompt. A run that had started gets "Continue where you left off", with the names of the tools and child agents that were running and a warning that a command may already have taken effect.
- Recovery skips settled sessions and runs that were waiting for input. It holds the continuation for review when the provider conversation changed, the provider never identified its conversation, or the host owner changed.
- A run is marked `delivering` before its continuation is queued. If the host stops again before that continuation starts, the next start holds it instead of delivering it twice.
- Recovery runs as background work after moved checkouts are restored. The desktop app starts background work only after its window mounts or a deadline passes.
