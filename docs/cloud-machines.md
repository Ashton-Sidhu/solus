# Cloud machines

A cloud machine is a Solus server that works for one organization. Members of
the organization run their agents on it. Nobody owns it as a person owns their
own computer. In the apps it shows as a **Cloud host**.

There are two ways to get one:

- **Solus makes it.** A member creates it in the console. The control plane
  starts, stops, and updates it through its compute provider.
- **You run it.** An operator starts a Solus server in the organization's own
  environment and joins it with a link code. This page is about that case.

Both use an organization enrollment code. To connect a personal computer, use direct pairing.

The design and its rules are in `plans/034-one-cloud-machine-kind.md`.

## Before you start

- Use a machine with new data. A Solus server that is registered already, or
  that holds sessions, cannot become a cloud machine. Use a new data directory
  (`--data-dir`) and a user account with no agent history.
- The organization's host rules must allow cloud hosts.
- Decide how members reach the machine (see the next section).

## The address of the machine

`--address URL` is optional. It says how the internet reaches the machine.

- **With an address**, members reach the machine at that HTTPS address, for
  example `https://machine.example.com`. The machine has no tunnel and does
  not need `cloudflared`. Run the HTTPS front on the machine itself (a reverse
  proxy such as Caddy or nginx). It must forward each request, WebSocket
  upgrades included, to the Solus server's proxied listener at
  `127.0.0.1:34118`. Set `SOLUS_TUNNEL_PORT` to change the port.
- **Without an address**, the machine gets a Cloudflare tunnel. Setup installs `cloudflared`. The machine needs no open port.

The address is necessary when your Solus Cloud has no tunnels. This is the
usual case when your organization hosts its own Solus Cloud with no Cloudflare
account. The command then stops with "This Solus cloud has no tunnels", and the
code is not used.

The address is an `https://` origin with no path, no query, and no user name
or password.

## Join the machine

1. In the console, open **Organization settings → Add your own machine**, and
   copy the command. The code in it works once and lasts ten minutes.
2. Run the command on the machine. Add `--address` when the machine has its
   own HTTPS address:

   ```sh
   curl -fsSL <install script> | sh -s -- --link CODE [--address https://machine.example.com]
   ```

   With Solus installed already:

   ```sh
   solus setup --link CODE [--address https://machine.example.com]
   ```

3. The command prints that the server is now a cloud host of the organization,
   and its address or the host name of its tunnel.

### A machine that a script starts

A machine with no person at it can join at boot. Put the link code in the
environment of the Solus server:

- `SOLUS_LINK_CODE`: the link code, with the Solus Cloud that issued it
  (`<ticket>@<host>`).
- `SOLUS_MACHINE_ADDRESS`: the HTTPS address of the machine. Omit it for a
  tunnel.

The server enrolls before it accepts a connection, and removes both variables
from its environment. While Solus Cloud does not answer, the server waits and
tries again. A code that Solus Cloud refuses ends the start. A machine that is
registered already ignores the code.

## What changes on the machine

- It has no pairing code. `solus pair` says so.
- It trusts no connection by network position, the loopback connection
  included. Members reach it through Solus with their account.
- Each session on it is the organization's work, and its records are saved in
  the organization's Solus API.
- It keeps this kind always. After an owner or an admin removes it, its data
  directory accepts enrollment codes only for that organization.
- You cannot change its address from the command line. To change the address,
  remove the machine and join it again with a new data directory.

## Work in the folder of another member

Each member has their own folder in the projects folder of the machine. New
clones and chats of a member go there. A member can also start a session in the
folder of a different member.

In the folder browser on desktop and web, the **Members** group of the places
lists the folders of the other members. Select one, then select the folder to
work in. The group shows only for a member of the organization, on a machine
that has folders of other members. On mobile, use **..** in the folder list to
go up to the projects folder.

The project list of a member shows the projects in their own folder, and each
project that they opened in the folder of a different member. Such a project
stays in your list until you remove it. When you remove it, it leaves only your
list: its owner keeps it. When its owner removes it from the machine's list, it
leaves your list too. A project that you did not open does not show in your
list.

**Move to project** on a started session accepts a folder of a different member
also.

On a machine that Solus makes, every member can read and change the files in
every member folder. The home of a member and their agent and GitHub logins
stay private.

## Agent sign-in on the machine

Each member signs in to Claude Code, Codex, and Google Antigravity on the
machine itself, with their own plan. The provider's own command does the
sign-in on the machine: Solus shows its link and sends back the code that the
provider's page gives. On app.solus.sh the **Agents** step of onboarding does
this on the machine that you chose. Settings → Providers → **Your seats** and
the **Sign in** card in a conversation do it too.

- The login stays on the machine. A machine that Solus makes keeps it on its
  disk, so a sleep, a stop, and a restore of the same machine keep it.
- Solus Cloud never reads the login, never keeps it in the account vault, and
  never copies it to another machine. Each machine needs its own sign-in.
- A member signs in to their own seat. A turn runs only on the seat of the
  person who sent it.
- A machine that Solus operates does not keep a pasted Claude token. Members
  sign in with their Claude account.

### Claude Code from the organization

An organization can give Claude Code to all members on its cloud machine:

- **Organization API key.** Pin `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN`,
  or Bedrock, Vertex, or Foundry) in the launch environment of Claude Code in
  the organization policy. Members then need no seat. Their seat shows "Your
  organization provides this agent on this machine". Codex does not use this
  rule.
- **Admin Console organizations.** Set
  `sessions.limits.providers.claudeAdminConsoleOrganizations` to one or more
  Anthropic organization UUIDs. The machine writes them as
  `allowedAdminConsoleOrgUUIDs` in
  `/etc/claude-code/managed-settings.d/50-solus-organization.json`. Claude Code
  then accepts only an Admin Console login of those organizations. API keys
  still work. Remove the field to remove the file.

The reasons are in `plans/provider-terms-compliance.md`.

## Status, updates, and removal

- To rename a cloud machine, open its details in Solus and select **Rename in
  Solus Cloud**. Any member of the organization can save a new name in the
  console. Solus shows the new name when it refreshes the account directory.
- `solus status` prints the organization and the address or tunnel host name
  from the local records. See the Solus apps or console for live status.
- `solus update`, `solus policy show`, and `solus host` do not work on a
  running cloud machine, because they use the loopback connection. An
  organization owner or admin updates the machine from Solus.
- To remove the machine, an organization owner or admin selects **Remove this machine**
  on its page in Solus or in the console. The Solus server keeps running until
  you stop it. To use the computer again, start with a new data directory.

## Machines that a service makes

An installation of an outside service can permit new machines: the sponsor
chooses a machine size, a maximum number (1 to 10), and a number of days
(`docs/outside-services.md`). Then a run of the service can make a cloud
machine that Solus makes, with the sponsor as its maker. Its label is the name of
the service and a number, and the host row has `service_installation_id`.

- A new session without a host ID creates a machine if the installation and organization allow it.
  Continuations use that same machine. The host checks agent credentials before it starts work.
- It sleeps as each cloud machine does. A new run of the service wakes it.
- **Its life is tied to its sessions.** While a session on it is open, Solus
  keeps it for the chosen number of days (30 by default) after its last work.
  Each session counts: a service session, and a session of each person on the
  machine that is not archived and had a turn. After the installation is revoked,
  a service session counts only when a person wrote a prompt in it after that.
  Each person who wrote a prompt in a service session counts as a person with a
  session on the machine, so they also get the notification below.
  When no session is open, or after the revoke, it keeps it for 3 more days. The
  last work is the latest of the machine's start, its last report of a turn that
  runs, the last turn of each session on it, and the start and end of its service
  runs. A session that waits for an answer or for a plan decision is not work. A
  turn counts as running only while its agent sent something in the last hour.
  Work in the editor or the terminal does not count.
- The sponsor, the owners and admins of the organization, and each person who
  has a session on the machine get a notification 3 days before the deletion.
  It names only the open service sessions that the person can see: the sponsor
  sees all of them, each other person sees the titles of the sessions in their
  projects, and a number for the others ("and 2 other sessions"). When the
  organization has nobody to tell, Solus delivers no notification, deletes
  nothing, and writes `record_notice_failed` in its log. When the sponsor left the
  organization, the owners and admins can still keep the machine. New work moves
  the date, and Solus then withdraws the notification. When the date comes
  earlier, a new notification gives 3 days again.
- Solus saves the date only after the notification was delivered, and deletes no
  machine without a delivered notification at least 3 days before.
- Solus deletes the machine only when it has no open run and did not report
  work. It checks this again in the transaction that deletes it.
- **Keep this machine** on its page (in Solus on desktop, web, and the phone,
  and in the console) makes it an ordinary cloud machine of the organization.
  The sponsor, an owner, or an admin can do this. Then only an owner or an
  admin deletes it.
- When the machine does not start, its run fails with `machine_failed`, and
  Solus deletes it.

Deletion destroys work on the machine that is not pushed.

## Agents can manage your hosts

An agent can do these tasks for you in a conversation
(`plans/035-cloud-machine-tools.md`, `plans/036-host-tools.md`). Each tool
applies only where its action is real. `solus_host_list` shows, for each host, the
actions that apply to it.

| Tool | Applies to |
| --- | --- |
| `solus_host_list` | Every host: your computers and the cloud machines of your organizations. For the local owner, also `nearby`: the Solus hosts that this host finds on its LAN or tailnet and that are not added yet, each with the address that `solus_host_add` takes. This is the same scan that the Add host dialog shows |
| `solus_host_add` | Pair a computer. With `organization`, join a machine that you run as a cloud machine of that organization |
| `solus_host_create` | A new cloud machine that Solus makes |
| `solus_host_start`, `solus_host_stop`, `solus_host_restart` | A cloud machine that Solus makes |
| `solus_host_update` | `release`: install the newest Solus release, on every host. `packages` and `setup_script`: only a cloud machine that Solus makes |
| `solus_host_check` | Every host: its self test, and its CPU and memory. Also its diagnostics and a CPU profile (docs/host-diagnostics.md) |
| `solus_host_remove` | Forget a host here. The machine and its sessions stay |
| `solus_host_delete` | A cloud machine. Solus destroys a machine that it makes, with its disk |

The organization tools read the people and teams of an organization, and read
or change its name and host rules (`list_organization_members`,
`read_organization_policy`, `update_organization_policy`).

The join (`solus_host_add` with `organization`): only the owner of the host, at that
host, can do this, because the host connects with its own SSH keys. The host
makes a link code and runs `solus setup --address URL` on the machine over SSH.
The code goes on the standard input of the command, so it is not in the
conversation, in a log, or in the command line of either machine. The
conditions of [Before you start](#before-you-start) apply, and the address must
be `https://`.

The rules:

- **Signed in for Solus Cloud.** The host sends each request to Solus Cloud as
  you, with the token it holds for you. A conversation of a person who is not
  signed in to Solus on that host does not get the tools that need it
  (`solus_host_create`, `solus_host_start`, `solus_host_stop`, `solus_host_restart`, `solus_host_delete`,
  and the organization tools). `solus_host_list`,
  `solus_host_add`, `solus_host_update` with `release`, `solus_host_check`, and `solus_host_remove`
  work signed out too.
- **Not this host.** An agent never stops, restarts, updates, or deletes the
  host that runs its conversation, because that ends the conversation. Do that
  from another host, or in **Settings → Machines**. It can check this host.
- **Only a machine that Solus makes has a stored setup.** On any other host,
  `solus_host_update` refuses `packages` and `setup_script`: install packages there
  yourself, or start a session there.
- **Approval.** `solus_host_delete`, `solus_host_remove`, and a change of the host rules
  ask for your approval first.
- **The machine card.** When you did not say a choice, the agent shows a card
  in the conversation: the organization of a new machine or of a join, when
  you are in more than one, or the packages and setup script of a machine to
  change. The card only collects your choice. Decline closes it, and nothing
  changes.
- Your role still applies: a member creates a machine, and an organization
  owner or admin changes, deletes, and sets the host rules. Only the owner of a personal
  host shares it.

## If the command fails

| Message | Cause |
| --- | --- |
| This Solus cloud has no tunnels | Give the HTTPS address of the machine with `--address`. The code is still good. |
| The address of this machine is not valid | Give an `https://` address with no path, for example `https://machine.example.com`. |
| This server is registered already | Use a new data directory. |
| This data directory belongs to a cloud machine | Use an enrollment code from the organization that owns the machine. |
| This server holds sessions already | Use a new data directory and a user account with no agent history. |
| That organization does not allow cloud machines | An organization owner or admin must allow cloud hosts in the organization's host rules. |
| The account that made the code is no longer a member | Get a new code from a member. |
