# Manage your hosts

On desktop or web, open **Settings → Hosts → Map** to see how this device reaches each host and which hosts can reach each other. Select a route to check its status.

## Pin or hide a host on this device

On desktop and web, open **Settings → Hosts → List**. Choose **Pin** to move a host above unpinned hosts, or **Hide** to remove it from host choices. To restore a host, choose **Show hidden hosts**, then **Show** beside its name. The map also offers **Pin host** and **Hide host** in the host menu.

On mobile, open **Settings → Environments**, choose the host, and use **Pin host** or **Hide host** under **On this device**. Turn on **Show hidden environments** in the list to reach a hidden host. You can also pin or unpin directly in the run host picker.

A hidden host keeps its pin. Showing it again restores its place in the pinned group. Each device or browser profile keeps its own preferences. Existing sessions, connections, and automatic target selection keep using the full host directory.

## Set the environment name

On desktop and web, select the host in **Settings → Hosts → Overview → Machine**.
On mobile, select it in **Settings → Environments → Connection**. Choose
**Environment name** to change the name the host reports. Clear the field and
save to restore the machine name. The control requires a connected host with
name support and host administrator access.

On the host, run `solus host name "Build machine"` to set the name,
`solus host name` to read it, or `solus host name --reset` to restore the machine
name. These commands work when the host is stopped. Use `--data-dir PATH` for
a different Solus data directory. Connected clients receive changes without a reconnect.
An explicit saved label or organization label keeps its display priority.

You can also ask an agent to rename a host. It needs administrator access on
the selected host. An empty name restores the machine name.

## Rename a saved host

On desktop and web, open **Settings → Hosts**, select a saved host, and
choose **Saved host label → Rename** in **Overview → Machine**. On mobile, open
**Settings → Environments**, select the saved host, and choose **Saved host label**
under **Connection**.

The label is saved in your host list. When signed in, the account keeps that
list. When signed out, the host that serves the client or the device keeps it.
Your sessions stay connected to the same host and use the same routes.

For an organization cloud host, choose **Organization label** to change its shared name.

## Change access on several hosts

To change who can reach several hosts, open **Settings → Sharing & access** and choose **All servers** in the host picker. On mobile, choose **All hosts**. Then choose the hosts to change.

If a host refuses a change, the other hosts keep it. Solus names each host that did not change and the reason, and **Try again** changes only those hosts. To set **Local only**, open that host by itself. On mobile you can change the availability and address sharing, but not the network settings.

## Connect two hosts

Your device can introduce two hosts you own when both are online. Open a host’s menu, choose **Introduce to**, and select the other host. You can also drag **+** from one host to the other.

Select the connection and choose **Forget** to stop the introduction on both hosts. Introduce them again to restore it. Pairings made from chat or the CLI cannot be removed from the map.

## Add a machine

Choose **Connect** on the **Add a machine** page. Solus can use an existing connection, a trusted network, or SSH. If you need a pairing code, run `solus pair` on the machine or choose **Show pairing code** in its command palette. Only choose **Ask it to approve** if someone at the machine can accept the request.

For a host that belongs to an organization, follow [Cloud machines](cloud-machines.md). To install a new version, see [Host updates](host-updates.md).
