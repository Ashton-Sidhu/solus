# Host Map

**Settings → Hosts → Map** shows each visible machine your agents can run on, how
this device reaches each one, and which of your hosts reach each other. It is
on desktop and web. Below a width of 37.5rem, the map shows the same routes as
a tree.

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
a different Solus data directory. The CLI and Settings write the same
`environment-name` file. Connected clients receive changes without a reconnect.
An explicit saved label or organization label keeps its display priority.

An agent can set the name for you with `solus_host_update` and `name` on the
host that you select, or on the host of its conversation. An empty `name`
restores the machine name. The agent uses the same operation as Settings, so it
also needs host administrator access on that host. It does not change a saved
host label.

## Rename a saved host

On desktop and web, open **Settings → Hosts**, select a saved host, and
choose **Saved host label → Rename** in **Overview → Machine**. On mobile, open
**Settings → Environments**, select the saved host, and choose **Saved host label**
under **Connection**.

The label is saved in your host list. When signed in, the account keeps that
list. When signed out, the host that serves the client or the device keeps it.
Your sessions stay connected to the same host and use the same routes.

For an organization cloud host, choose **Organization label** to change its shared name.

## Routes

Each host with a card has one line for each saved route from this device, in
the order that Solus tries them. A mark near the card shows the kind of the
route (local network, Tailscale, VPN, public address, SSH forward). Its tooltip
gives the address and the state.

| State | Line | Mark |
| --- | --- | --- |
| In use | Solid, green, as wide as its traffic | Solid border |
| Standby | Solid, thin, quiet | Solid border |
| Connecting | Dotted, amber, moving | Dotted border |
| Not in use | Dashed, quiet | Dashed border |
| Not answering | Long dashes, red | Dashed border |
| Refused, different server | Dash and dot, red | Dashed border with × |
| Blocked here | Sparse dots, quiet | Dotted border with ⊘ |

Each state that is not healthy has its own dash pattern. The map is therefore
readable without color, in forced colors, and with reduced motion. A host card
shows its state in its outline too: dashed when the host does not answer, and
dotted while it reconnects. In a folded zone every host is one square tile, colored
by its state; the summary row above the tiles counts each state with an icon, and
each tile names its state in its tooltip.

A zone with more hosts than its cards (5 for your machines, 3 for Solus Cloud,
1 for shared hosts) shows small tiles and one line. Use the unfold button in
the zone header to show a card for each host in place, up to 40. The zone page
(the arrow) lists all of them.

## Updates

A host with a Solus or agent release to install shows the update icon beside
its name. The attention list above the map and the host's menu offer
**Update**.

While Solus updates a host, the line under its name shows the current step
(for example, **Downloading 78%** or **Reconnecting**). The ring around the
host fills with the whole update in place of its CPU. The card does not show
the host as a problem while it restarts. See [Solus updates on a host](host-updates.md).

## Hosts that reach each other

A person's hosts reach each other with no step: a device that is the owner of
two hosts introduces them automatically. The map draws a line between two of
your hosts that reach each other, on the outer side of **Your machines**. An
arrowhead points into each host that is reached, so a two-way line has one at
each end. A healthy line is neutral. A line that expires soon, fails, or has
expired has its own dash pattern and color.

While signed out, when you connect as the local owner, Solus can also pair your
device with the personal machines that host was introduced to.
The host asks each machine for a one-use code. Your device checks the machine's
identity, connects to it directly, and saves its own credential.

To introduce two hosts yourself, for example after you forgot an
introduction:

- Drag the **+** beside one of your hosts onto another host. A drop on a
  machine marked **Found nearby** adds that machine. For a machine that runs
  Solus, the drop does what **Connect** does in the machine's row on the
  **Add a machine** page: the machine's setup opens at once and pairs in the
  first way that needs nobody at that machine. First it pairs with no code if
  the machine trusts devices on this network. Then it pairs over SSH, with the
  SSH access of this device. Only when neither works does it ask for a code:
  run `solus pair` on that machine, or open
  **Settings › Hosts › This device › Access** there. A machine found on
  Tailscale pairs as a Tailscale route. A WSL distro is set up; a machine from your SSH
  config opens the SSH form, filled in. A drop on empty space says what a drop
  takes.
- While you drag, the line leaves the side of the host that faces the pointer,
  snaps to the nearest edge of a host or found machine a drop would act on, and
  turns green for a drop that works or red and dashed for one that does not. A
  label beside the pointer says what the drop will do.
- Shift-click or Shift-drag to pick several hosts, then drop the **+** on one
  of them to introduce the host to all of them.
- From the keyboard, open the host's menu (the menu key) and use
  **Introduce to**, or select the host and use **Introduce to** in its details.

An introduction made this way also undoes an earlier **Forget** on either
host. Only hosts that this device owns and that answer can be introduced.
Solus Cloud machines reach your hosts through your account, and shared hosts
belong to someone else. If you drop the **+** on a host that cannot be
introduced, the map says why at the top.

Select a line to see each direction and its health. **Forget** stops an
introduction on both hosts. The two hosts stay forgotten until you introduce
them again. A pairing made from chat or the CLI shows its health but has no
**Forget** on the map.

## How Solus pairs a machine

Every way to add a machine uses the same order: a drop on the map, **Connect**
and **Add N machines** on the **Add a machine** page, **Pair with a code** there,
the **Add host** dialog, and the agent's add-machine card on desktop, web, and
the phone. Each way comes before the next because it needs less from you, and
only the last needs anything from the machine itself:

1. **Through a host you already reach.** A host that paired the machine or was
   introduced to it makes a code there for this device (`hostsPairClient`), or
   this device makes one on a host it reaches (the agent's card).
2. **No code.** The machine lets this device, or the session's host, join
   because its network trusts it (**Access** › local network on that machine).
3. **SSH.** Solus signs in with SSH and pairs (the host stage, and the agent's
   card after a refused join, or on an SSH row; [docs/add-machine-card.md](add-machine-card.md)).
4. **A code.** Run `solus pair` on the machine, or choose **Show pairing code**
   in the command palette of Solus there. Every surface says this
   (`pairCodeSteps` in `packages/client-core/src/pairing.ts`).

An approval request needs somebody at the machine, so Solus never chooses it
alone. Where it is offered, you choose it: **Ask it to approve** in
**Pair with a code**, and **Ask … to approve instead** on the agent's card.

## Selecting, moving, and finding

- Use **Status**, **CPU**, or **Sessions** to change the color of host tiles.
  Use the live updates button to pause or resume updates, and the radar button
  to scan for machines you can add. Hover over a control or move keyboard focus
  to it to see its tooltip.
- Click a host to select it. Its details show its routes and the hosts it
  reaches. Click it again, or press Enter again, to open the host's page.
- Drag the background to move the map. Pinch, or hold Ctrl or ⌘ and scroll,
  to zoom. The buttons in the corner zoom and fit the map.
- In **Find**, press Enter to go to the next match and Shift+Enter to go to the
  match before it. The map opens a folded zone if necessary, centers the host,
  and selects it.

The map is one Tab stop. Arrow keys move between hosts, Space picks a host,
`+` and `-` zoom, `0` fits the map, and Escape clears the selection.

## Mobile

The mobile app has no host map. It keeps its connections list. This is a
product decision for this change: the map's capabilities (route states, reach
between hosts, introduce, and forget) are on desktop and web only.
