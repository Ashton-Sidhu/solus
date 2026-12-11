# Issue writes between hosts

A session can work on an issue that a different host reads. For example, your Mac reads the issue, and the session runs on a cloud machine. The agent cannot write to the issue from there. Its write waits on the host of the session (the table `outbox_ops`), and your desktop or web client delivers it to the host that reads the issue.

These writes can wait: a comment on an issue, a status change, a new work for the issue, and a change to a work of the issue.

## Who owns a waiting write

Each row has an owner (`created_by`) and an organization (`organization_id`). Solus sets both when it makes the row.

- The owner is the person whose turn made the write.
- When no person started the turn, such as a report from another session, the owner is the owner of the session.
- When there is no session owner, the owner is the owner of the host.

`outboxList` and `outboxAck` read and change only the rows of the caller. The condition is in the query. An administrator of the host or of the organization does not see the rows of other persons. A guest cannot use these methods.

## How a write arrives

1. The client reads its person's rows on each connected host. It does this when a host connects, when a host becomes ready again, and when a host announces a change.
2. The client finds the host that reads the issue and sends the write there with `outboxApply`.
3. That host applies the write with the rights of the person who sends it. This is the owner of the row, because a client reads only its own rows. The host does not use the rights of its owner, and it does not trust an author name in the write.
4. The client removes the row from the first host.

The same write can arrive two times. The receiving host keeps a receipt for each person and write, and applies the write one time.

## When a write is refused

| Case | Result |
| --- | --- |
| The person cannot see or edit the work, or the work does not exist | Refused, with the same text for both |
| The work changed after the agent read it | Refused |
| The person's GitHub, Jira, or Linear account cannot write to the issue, or cannot read it | Refused, with the reason from the provider |
| The receiving host cannot read the issue because the person has no connected account there | Refused, with the reason |
| The provider does not take a comment for a different reason | The comment stays on the issue as unsent, and the person can send it again |
| The provider does not answer a status change | The row waits, and the client tries again |

A refused row stays on the first host with its reason. The issue page shows the reason and a **Dismiss** button. The issue dot above a conversation has the same reason in its tooltip.

## What the agent knows

The tool answer says that the write is not made yet, that a desktop or web client of the person delivers it, and that the other host can refuse it. `read_issue` shows a waiting comment as "not sent yet".

## Mobile

The mobile app does not deliver these writes and does not show them. A person who uses only the mobile app reads in the agent's answer that the write waits. It arrives after the same person opens Solus on desktop or web with both hosts connected.
