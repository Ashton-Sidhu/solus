# The Add machine card

An agent asks to add a machine with `solus_host_add`. The **Add machine** card lists
the machines that you can add. You choose one and click **Add**. The card does
the work on the session's host, then answers the agent with the outcome only. A
code or a password goes to the session's host once and is not kept.

## The order of the ways

The card uses the same order as a drop on the host map and every other way to
add a machine ([How Solus pairs a machine](host-map.md#how-solus-pairs-a-machine)).
One **Add** goes down the list and stops only where it needs something from you:

1. **From this device**: a host that this device reaches as its owner makes a
   pairing code there.
2. **No code**: the session's host joins the Solus at the machine's address,
   when the machine's network trusts it.
3. **SSH**, with the SSH access that the session's host already has: its keys,
   `~/.ssh/config`, and `known_hosts`. The user is the one in
   `~/.ssh/config`, else the user of the session's host.
4. **A code**: run `solus pair` on the machine, or choose **Show pairing code**
   in the command palette of Solus there.

Each row shows the machine's operating system mark (Apple, Windows, or Linux),
its address, and where it starts:

- **From this device**: step 1.
- **No label**: a machine found on the network (LAN or tailnet) at a plain
  `http` address. Steps 2, 3, and 4. When `~/.ssh/config` names the same
  address, SSH uses that entry.
- **Code if it asks**: an `https` address, where SSH does not answer. Steps 2
  and 4.
- **SSH**: a machine from `~/.ssh/config` with no Solus address. Add opens its
  SSH details first, as a drop on the host map opens the SSH form.

An approval request needs somebody at the machine, so the card never chooses it.
You choose it: **Ask … to approve instead**.

## SSH details

The SSH details show the **User**, a **Password** (optional), and an
**Identity file** (optional). Leave the password and identity file empty when
the session's host already has SSH access to the machine. They open:

- when SSH refuses the keys of the session's host. A warning asks for the
  password or an identity file.
- when SSH connects but the add fails. An error says why.
- on an SSH row from `~/.ssh/config`, at the first **Add**.
- when you choose **Use SSH instead**.

**Add** sends from the details. **Back** returns to the list. **Use a code
instead** goes to the code field on a machine with a Solus address.

When SSH cannot connect at all (the connection is refused, times out, or has no
route), the card goes to the code field and shows why. **Use SSH instead** goes
back.

When Solus already runs on the machine, the SSH add uses it as it is. Solus is
not installed again.

## Messages

The card shows its messages as callouts: **Info**, **Note**, **Warning**, and
**Error**. On desktop and web each one is one line, and its full text is the
tooltip. On a phone the text wraps.
