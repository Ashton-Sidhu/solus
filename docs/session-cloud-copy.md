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
Solus Cloud (`listMySessions`) is only a fallback for a session whose host is
not connected. The list from a host is a view: it does not show children,
archived sessions, or sessions that are older than the list window. Thus a
client never reads "the host does not list it" as "the host does not have it".
A client uses two rules:

1. **The owner decides.** A client does not show a cloud row when the host
   that last ran the session (`lastRunHostId`) is connected. A client finds
   that host from its registered host id: a host from the directory by its
   `uplink.hostId`, and the client's own host by its installation in the
   directory (`HostCatalog.localServerOf`).
2. **The same rule for each list.** A child session is never a top-level row.
   A host sends the parent of each session in its card (`parentSessionId`), so
   a client applies this rule to a cloud row too.

A card that a host sent before this change has no parent. The row gets its
parent when its host sends the session again.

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
the composer shows no host card of its own. When the conversation has rows,
the composer shows the host card, as before.

## When the setting changes

- **Off to on:** a host sends the rows of a session on the next change of that
  session.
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

Deploy the Solus API before hosts that send `parentSessionId` in a card. The
card is a strict object, so an older Solus API refuses a card with this field.
A newer Solus API accepts a card without it and stores no parent.
