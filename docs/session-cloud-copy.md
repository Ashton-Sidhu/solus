# Save sessions to Solus Cloud

One setting says if the conversation of a session leaves the host that ran it:
**Save sessions to Solus Cloud** (`sessionCloudSync`). This page tells you what
the setting governs, where it is set, and what a reader gets in each case.

A host has no switch for this setting. The operator of the control plane sets
it for each host and each person that the control plane serves.

How a client selects its source from this setting is in `docs/read-sources.md`.

A personal host saves sessions to Solus Cloud only when its owner connects it to
their account: its availability on its **Access** page is **Connected to my
account**. A sign-in on a client does not connect a host. The default
availability is **Reachable from my devices**, and no session data leaves the
host in that state (`docs/plans/host-availability.md`).

## Where the setting is

| Level | Where | It governs |
| --- | --- | --- |
| A control plane | The deployment config `SESSION_CLOUD_SYNC` of solus-cloud. It is `true` by default. `false` stops each host that the control plane serves. | Each session on each host of that control plane |
| An organization | The session limit `sessionCloudSync` in the policy document, in **Settings → Policy** | The work of that organization, on each host |
| An MDM policy | The same limit in the MDM policy of a computer | Each session on that computer, personal work included |

```json
{ "schemaVersion": 1, "organization": { "name": "Example" },
  "sessions": { "limits": { "sessionCloudSync": false } } }
```

The host enforces the setting before it sends anything. The answer is one
function, `sessionCloudCopyRefusal` in
`packages/server/src/host/policy/host-policy-store.ts`: the control plane's
config, then the policy. The host reads the config in its standing
(`HostOrganizationsResponse.sessionCloudSync`) every five minutes. Until the control
plane answers, and when an older control plane does not say, the host reads
`true`. A host that has not received the policy of an organization sends
nothing of that organization's work.

The control plane does not refuse a copy at receipt. A host from a release
before this config sends copies whatever `SESSION_CLOUD_SYNC` says.

## What the setting governs

| What a host can send | On | Off |
| --- | --- | --- |
| Transcript rows: the prompts and the answers | Sent | Not sent |
| Activity rows of the session | Sent | Not sent |
| Turn diffs | Sent | Not sent |
| Insights texts of a turn: prompt, system prompt, response, thoughts | Sent | Not sent |
| Insights numbers of a turn: model, cost, times | By the Insights rules | By the Insights rules |
| The session repository, for a session that continues on a different host | Sent, when session storage is on in Solus Cloud | Not sent |
| The code bundles of the session repository, in object storage | Sent with the repository | Not sent |
| The record of an organization session: title, description, project, host, times | Sent | Sent. The Solus API admits each organization session before its agent starts. |
| The record and the list state of a personal session: title, project and folder paths, branch, times, and whether it is completed, archived, or snoozed | Sent, when the session has a copy of its repository in Solus Cloud | Not sent |
| Share rows of an organization session | Sent | Sent when a share changes |

The title and the description of a session are written from its first prompt.
Thus, with the setting off, the correct statement to a customer is "Solus Cloud
stores no conversation of your sessions". Do not say that nothing from a prompt
reaches Solus Cloud.

## Limits of the cloud copy of a session repository

The format is in `docs/plans/session-storage.md`.

- A host sends only a repository whose first manifest is version 2. A session
  that began on an older release stays on its host. Another host gets it only
  from that host.
- A host sends one commit at a time, and the code bundles of a commit before
  the commit.
- A host stops the push of a session when Solus Cloud refuses it for good, or
  when the session passes 900 MiB. The host sets `session_storage.push_stopped`
  and records the reason in `session_storage.push_error_reason`, the column that
  holds every push error, for example "This session is too large for the cloud
  copy." No client shows this reason yet. The session stays on its host,
  and another host can still get it from that host.

## What a reader gets

| | The organization saves its sessions | The organization does not |
| --- | --- | --- |
| A session on a cloud machine | In the list from the Solus API. Readable while the machine is off, from the copy. | In the list only while the machine is on. Readable only from the machine. |
| A session on a personal host | In the list from the host. A published session is readable from the copy while the host is off. | In the list only while the host is on. Readable only from the host. |
| Session search | The hosts, and the Solus API for cloud machines | The hosts only |
| A machine that Solus makes, while it is stopped | Its sessions are listed and readable | Its sessions are not listed until it starts |

### Who lists a session

The host that ran a session owns its row in the session list. The list from
Solus Cloud (`GET /v1/sessions?home=person`) is only a fallback for a session
whose host is not connected. The list from a host is a view: it does not show children,
archived sessions, or sessions that are older than the list window. Thus a
client never reads "the host does not list it" as "the host does not have it".
A client uses two rules:

1. **The owner decides.** A client does not show a cloud row when the host
   that last ran the session (`lastRunHostId`) is connected. A client finds
   that host from its registered host id: a host from the directory by its
   `uplink.hostId`, and the client's own host by its installation in the
   directory (`HostCatalog.localServerOf`).
2. **The same rule for each list.** Solus Cloud has the real record and the
   list state of each copy, so it uses the list rule of a host
   (`sessionListedClause`). Children, archived sessions, and sessions that are
   older than the list window are not rows. Completed and snoozed sessions are
   in their own groups. Solus Cloud does not have the pull request links of a
   personal session. Thus a session that is older than the window and has an
   open pull request is in the list of its host, but not in the list of the
   cloud.

### The state of a personal session has one owner

The host that ran the last turn owns the state of a personal session:
completed, archived, and snoozed. Solus Cloud has a copy. The state goes in one
direction, from the host to Solus Cloud, and the Solus API refuses a change to
the copy.

1. **The host sends.** Each change of the record, the state, or the view of a
   session with a copy puts one `personal-session` row in the delivery queue
   (`RunnerDelivery.reportPersonalSession`). A newer row replaces the row that
   waits. At boot, when the host joins, and when its owner signs in, the host
   sends each copy that was active in the list window.
2. **Solus Cloud stores.** `applyPersonalSession` writes the record and the
   state in the scope `person:<account>`. It ignores a host that is not the
   host of the last turn. Then it sends `session.cloudCopyChanged`, and each
   client of the person reads that one session again.
3. **A change on another client goes to the host.** When a person completes,
   archives, or snoozes a session from the cloud list, the client sends the
   change to the host of the session. When the host is away, the change waits in
   the outbox of that client (`SessionListOutbox`), and the list shows it at
   once. The client sends it when the host comes back.
4. **An old change does not win.** Before a client sends a change that waited,
   it reads the session from the host. If a turn started after the person made
   the change, the client drops a complete, an archive, or a snooze.

The change waits only in the browser or the app where the person made it. Other
clients show it after the host has it. When a client does not know the host of
a session, the row has no Complete, Archive, or Snooze.

On the phone, a snooze does not wait. It needs the host to be connected.

When a personal session becomes an organization session, its record and its
state move from the scope of the person to the organization
(`moveSessionToOrganization`).

### A session with no machine

A person can be signed in to Solus Cloud on a client that has no connection to
the machine that ran a session. The client has only the copy. On desktop and
web (`cloudTranscripts.hasNoMachine`):

- **The sidebar** puts these sessions in one group, **Cloud copies**, below the
  sessions of connected machines. The group is open when
  no machine is connected, and folded when one is. A row shows its project and
  its title. It does not show the organization, and it does not show
  "Removed host".
- **The conversation** shows the copy. It opens with no machine.
- **The input bar** is replaced by one bar (`CloudCopyBar.svelte`): "Cloud
  copy", what to do, and one action (`cloudCopyOffer`):
  - **Connect <machine>**, when the machine that ran the session shares its
    address and this client has not connected it.
  - **Continue**, when a different machine that can take the session is
    connected.
  - **Start and continue** (or **Continue** when the machine is on), on a cloud
    machine of an organization of the person. The session moves to the
    organization first. See "A personal session moves to an organization".
  - The steps to share the address, when the machine does not share it.
  - **Connect a machine**, when no machine is known.
  - **Reconnect**, **Start**, or **Pair again**, with **Details**, when the
    machine is known to this client but offline.

  The bar shows the first action of this list that applies. When the machine
  is known to this client but offline, its own action stays first, and the menu
  of the bar has **Move to <machine>…**. Address sharing is in
  `docs/plans/host-availability.md`, decisions 10 to 15.
- **The project panel** and its button are hidden, because no machine can
  answer for the folder or for Git.
- When there is no copy, or its read fails, the page says this in plain text
  in place of the conversation. A failed read has **Try again**.

When the machine that ran the session connects, the open copy moves to it and
the normal input bar comes back. The copy does not move to a different machine
until the person selects **Continue**. The Solus API is not a machine: its
connection does not cause this move.

The phone does not have this state yet. It lists no copies when it has no
saved machine.

### A personal session moves to an organization

A cloud machine works only for its organization. Thus a personal session can
continue there only after it moves to that organization. The person does this
from the cloud copy bar.

1. **The client asks.** `cloudMachineFor` selects the machine: the selected
   organization first, then a machine that is on. A machine counts only when
   its organization saves sessions to Solus Cloud and the client is connected to
   the Solus API of that organization. A dialog says that the organization will
   own the session, that its rules apply, that the session stays private, and
   that the move cannot be undone.
2. **The Solus API moves the copy** (`updateSession`,
   `PATCH /v1/sessions/{sessionId}` with `organizationId`, `movePersonalSession`). One
   transaction moves the record, the transcript, the turn diffs, the activity,
   and the session repository, also for the child sessions. The code bundles
   stay where they are: the repository name tells `sessionCodeScope` their
   scope.
3. **The client starts the machine** (`RunHostChanges.moveCloudCopy`). The
   input bar comes back at once. A prompt that the person sends while the
   machine starts waits, and goes when the machine is ready. If the machine
   does not start, the text goes back to the input bar.
4. **The machine takes the session** from Solus Cloud, and saves each next turn
   to the organization.

Rules:

- Only the person can move a session, with their own sign-in. A cloud machine
  that acts for the person gets 403.
- The answer is 409 when Solus Cloud has no complete copy, or when the session
  runs. A machine that stopped in a turn blocks the move for 10 minutes only.
- The session stays private to the person until they share it. The Solus API
  says this to the machine with `isPrivate` on the read token of the
  repository, because the machine shares other project sessions with the
  organization.
- The organization operates the machine, so the files of the session are on a
  machine of the organization.
- The computer that ran the session before keeps its own copy. Solus Cloud
  refuses its later pushes and ignores its later rows. A turn that the person
  runs there after the move stays on that computer.
- To repeat a move does nothing.

The phone shows a session that moved, but it cannot start a move.

### A session whose machine is away

When the host of a session is away and the conversation shows no rows, each
client shows one card in the conversation (`awayHostCloudText` in
`packages/client-core/src/session-cloud-read-text.ts`). Its title names the
host, for example "sidhu is offline". It has two rows, and each row has its
own state and its own action:

- **The host**, with its operating system logo, its state, and **Reconnect**
  (or **Start** or **Pair again**).
- **Solus Cloud**, with the state of the copy. The row shows only when someone
  is signed in to Solus Cloud.

A failed read of the copy says its cause (`sessionCloudReadFailure`):

| Cause | The Solus Cloud row says | Action |
| --- | --- | --- |
| The connection to Solus Cloud dropped | Lost the connection · couldn't load the read-only copy | **Retry** |
| Solus Cloud refused the sign-in | Your sign-in expired | **Sign in** |
| Any other failure | Couldn't load the read-only copy | **Retry** |
| There is no copy for this account | No copy of this conversation for your account | None |
| The setting is known to be off | Cloud sync is off for this conversation | None |

The button of the action most likely to help is solid. **Details** shows the
host's connection checks and the code of a failed read. While the card shows,
the composer shows no host card of its own. When the conversation has rows
from the copy, desktop and web show the cloud copy bar in place of the input
bar.

## When the setting changes

- **Off to on:** a host sends the rows and the record of a session on the next
  change of that session.
- **On to off:** hosts stop. Rows that Solus Cloud has already stay there. A
  client does not read them, because the directory says that the organization
  does not save its sessions. A purge of those rows is not built.

## Release order

A client gets the setting of each organization from the directory
(`DirectoryWorkspace.sessionCloudSync`). The control plane sets it to `false`
when its own config is `false`. A client gets the config of the control plane
from the directory too (`DirectoryResponse.sessionCloudSync`); it uses it to
say why a personal session on a host that is away has no copy. Update the
control plane before the clients. A client that gets no value reads as before:
it treats the organization as one that saves its sessions.

A session moves to an organization only with a new Solus API, a new client, and
a new cloud machine. An older cloud machine does not know `isPrivate`, and its
strict reader refuses the token, so it cannot take a private session.

Deploy the Solus API before the hosts and the clients. A migration removes the
columns of the old session card from `session_repositories`, and `GET
/v1/me/sessions` is gone.

- **A new host with an older Solus API:** the API refuses the row kind
  `personal-session` with `unknown_kind`, and the host stops sending it until
  the API knows it. The API also refuses the head of a session without a card,
  and the host tries again later.
- **An older host with the new Solus API:** the API ignores the card. The
  session has no record in Solus Cloud, so it is not in the cloud list until
  its host is updated.
- **An older client with the new Solus API:** it lists no cloud copies.
