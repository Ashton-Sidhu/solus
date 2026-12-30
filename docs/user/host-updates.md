# Update Solus

On desktop and web, open **Settings → Hosts**, choose the host, and select **Update Solus** in **Overview**. On mobile, go to **Settings → Maintenance** and select **Install**. The host’s policy and your permissions determine which updates you can install. Solus Cloud updates the hosts it manages.

A standalone server may download an update in advance. You decide when to install it. During installation, the host waits for active work to finish and blocks new turns. You can cancel while it waits. Leave enough disk space for a backup of your host data. If the backup fails, the host keeps running the old version.

Solus reconnects after the host restarts. If the update fails, check the reason in the host’s overview before retrying.

## When an update check fails

A failed check does not mean that a host is up to date. In **Settings → Hosts**, the button beside **Add machine** counts the available updates and the failed checks. Select it to see them for each host you administer, with the reason a check failed. From there you can install the updates or select **Check again**. The host’s **AI providers** page shows the same reason beside the agent. On mobile, open **Settings → Maintenance**.

If Solus already knew about an update, you can still install it. Other hosts and agents update as usual.

## Update the desktop app

Choose **Install updates** in desktop Settings to download the app update and update eligible connected hosts. Choose **Restart to update** to install the desktop app update. Quitting alone leaves it pending.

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

## Antigravity CLI updates

Open the host's provider settings on desktop or web, or Maintenance on mobile.
For a supported standalone Antigravity installation, **Update to** runs
`agy update` on the host. Solus checks the version after the command finishes.
For a Solus-managed installation, the same action downloads and verifies Google's
release. If you set a custom binary path or use a package manager, use the
original installer to update that copy.
