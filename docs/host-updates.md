# Solus updates on a host

A host that runs Solus with `solus start` or `solus-server` can update itself.
The server checks every hour. When you install an update, the host checks again
for the latest stable release with an archive for its platform and architecture.
If the check fails, the last known offer stays available. The supervisor still
verifies the archive before it switches versions.

In desktop Settings, **Install updates** starts the app download and updates
on eligible connected hosts. The app uses its configured update feed. Restart
the app when the download is ready. The app checks every hour, 15 seconds after
the computer wakes, and once more two minutes after a failed check. A failed
check keeps the current offer visible.

Web and mobile can still check and install server updates on connected hosts.
The host's update policy and your permissions control which updates you can
install. Solus Cloud updates the hosts it manages.

The server supervisor updates the host in three steps:

1. **Download.** The supervisor downloads the release archive, then checks
   and unpacks it. During the download, it tells the server how much it has
   downloaded, in steps of 2%. The update receipt does not keep this value.
2. **Wait for active work.** No new turn starts. The supervisor waits until
   the work that runs now stops. You can cancel the update during this step.
3. **Restart.** The server stops and starts on the new version. If the new
   version does not start, the supervisor starts the old version again.

`serverUpdateProgress` in `packages/client-core/src/server-update-steps.ts`
turns the update operation into these steps for each client. A host on an
older version does not report a percentage, so its clients show the steps
without one.

## Where you see it

| Surface | Before an update | During an update | After an update |
| --- | --- | --- | --- |
| **Settings → Hosts → host → Overview** (desktop and web) | Version, release, **Release notes**, **Update Solus** | Step timeline and a bar for the whole update | One line: updated, failed with the reason, or cancelled. **Retry update** after a failure |
| **Toast** (desktop and web) | "Solus 0.43.0 on *host* is available", with **Update** and **Later** | "Step 1 of 3 · Downloading 78%", with a bar | The result, with the reason for a failure |
| **Host map** (desktop and web) | The update icon beside the host name | The current step under the name, and the ring around the host fills with the update | The ring shows CPU again |
| **Settings → Maintenance** (mobile) | Version and release, **Install** | Step list, a bar, and a toast | The result in the note, and a toast for an update the page saw run |

While a host restarts, the clients cannot reach it. The host closes its
sockets as a planned restart (`docs/host-restarts.md`), so for the first 12
seconds the step reads **Restarting**, then **Reconnecting**. The host map does
not show the host as a problem. Clients dial the host about once a second, so
they connect again about one second after the new version is confirmed.
The update is done when the host answers on the version it installs. The
supervisor reports its result while the new server starts, before clients
reconnect, so a client does not wait for that report: `settledHostUpdate` in
`packages/client-core/src/server-update-steps.ts` reads the running version,
and every surface on desktop, web, and mobile uses it.

Desktop and web read update status when the connection comes back. While an
update is active and the host is connected, they read it again every five
seconds if the host has not yet reported the result.

## Antigravity CLI updates

Open the host's provider settings on desktop or web, or Maintenance on mobile.
For a supported standalone Antigravity installation, **Update to** runs
`agy update` on the host. Solus checks the version after the command finishes.
For a Solus-managed installation, the same action downloads and verifies Google's
release. If you set a custom binary path or use a package manager, use the
original installer to update that copy.
