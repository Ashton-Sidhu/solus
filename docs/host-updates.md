# Solus updates on a host

A host that runs Solus with `solus start` or `solus-server` can update itself.
The server checks after startup and every hour. If host policy permits updates,
the supervisor downloads, verifies, and unpacks the latest compatible stable
release in the background. This uses disk space and network data. You can
continue to start work. The host waits for you to install the update.

When you install an update, the host checks again. If the check fails, the last
known offer stays available. The supervisor can use a download in progress or
a verified copy from a previous check, even after a server restart. It checks
the source, version, archive checksum, and server files before it uses the copy.
If staging fails, the next check or install can try again.

The desktop app downloads updates from its configured feed when automatic
downloads are on. In desktop Settings, **Install updates** starts any necessary
app download and updates eligible connected hosts. Choose **Restart to update**
to install the app update. Quitting the app alone does not install it.
The app checks every hour, 15 seconds after
the computer wakes, and once more two minutes after a failed check. A failed
check keeps the current offer visible.

Web and mobile can still check and install server updates on connected hosts.
The host's update policy and your permissions control which updates you can
install. Solus Cloud updates the hosts it manages.

## Database upgrades at startup

When Solus upgrades an existing host database, the desktop startup screen
and the host's web page show the current step and elapsed time. The solid
part of the bar counts steps that SQLite committed. The lighter part shows
the current step. Steps can take different amounts of time.

Solus shows a notice when a step can rewrite a table or when it takes
15 seconds. The workspace opens automatically when the host is ready.
The mobile app connects to hosts and does not upgrade this database.

## Linux desktop

[Choose a Linux installer](https://solus.sh/download/linux) for Intel or AMD
x64 computers. Ubuntu and Debian use the amd64 package. For an AppImage, make
the file executable and run it directly. The Linux ARM64 server archive does
not contain the desktop app.

If you run your own extracted copy of the Solus AppImage, the desktop app
checks the release feed for a newer version. It reads only the release
information. **Install updates** skips this copy. **View downloads** opens the
installer page or the update site that your organization configured.
After installation, change your shortcut to open the installed app or the new
AppImage file. Older extracted copies need one manual update to get this notice.

Dismiss the sidebar notice to hide that version. You can still find it under
**Settings → About Solus** or use **Check for updates**. A newer version shows
the notice again. System packages and system-owned copies keep their manual
update path. An organization can disable checks through its update policy.

## Server installation

The server supervisor updates the host in three steps:

1. **Download.** The supervisor uses the staged release if it is valid.
   Otherwise, it downloads, checks, and unpacks the release. During the
   download, it tells the server how much it has
   downloaded, in steps of 2%. The update receipt does not keep this value.
2. **Wait for active work.** No new turn starts. The supervisor waits until
   the work that runs now stops. You can cancel the update during this step.
3. **Restart.** Before the server stops, the supervisor backs up the data
   folder so that it can return to the old version. It does not back up the
   files that it can download again or that must stay as they are:
   `logs`, `models`, `chrome-for-testing`, and `agents/*/releases`. If the
   disk does not have space for the backup, the update fails and the server
   continues on the old version. The supervisor copies each SQLite database
   in WAL mode while the server still runs, and keeps a read transaction open
   on it. After the server stops, it copies only the WAL files and the other
   small files. The server stops and starts on the new version. If the new
   version does not start, the supervisor puts back the backup, keeps the
   folders it did not back up, and starts the old version again. If
   the old server does not stop in 60 seconds, the supervisor stops its
   process, marks the update as failed, and starts the old version again.
   The server log records each shutdown step that takes 2 seconds or more
   (`server_shutdown_step_waiting` and `server_shutdown_step_slow`).

`ServerUpdate` in `apps/cli/src/lib/server-update.ts` owns one update: its
receipt (`update.json`), the staged release, the data backup, and each step,
including the recovery after an interrupted update. The supervisor
(`server-supervisor.ts`) only starts, stops, and restarts the server process
and passes its messages to the update.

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
