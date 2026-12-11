# Plan 038: Access is decided in the query

Status: BUILT, 2026-12-09, on `main` in `solus` and `solus-cloud`.
Category: architecture and performance. Risk: HIGH (every access path in the Solus API and Solus Cloud changes).
Changes plan 010 (decisions 4 and the "one live check") and `docs/plans/host-account.md` (decisions 1–3).
Repositories: `solus` and `solus-cloud`.

## 1. The problem

On 2026-12-08, from 21:15 to 21:45 UTC, one person sent some prompts and opened some sessions. The Solus Cloud database ran 3,686 queries in that time, about 2 each second. Most of them did no work for that person. They checked, again and again, facts that seldom change: grants, memberships, shares, host registration, and organization policy.

| Source | Queries in 30 min | Code |
| --- | --- | --- |
| Session access before each session request, and before each event for each connected client (3 queries each) | about 780 | `boot-solus-api.ts:105-107, 121-123`, `sharing/share-manager.ts:231, 781`, `data/sessions/transcript-reads.ts:69` |
| Organization poll of each host (about 7 queries each), with its registration read | about 600 | solus-cloud `uplink/host-control.ts` `readHostOrganizations`; `host/organizations.ts` `REFRESH_MS`; `transport/handlers/organization-handlers.ts:49` |
| Delegation check before each delegated request (7 joined tables) | about 120 | solus-cloud `auth/delegations.ts` `readDelegation`, `uplink/v1.ts:140` |
| Rate-limit upsert before each host read | about 115 | solus-cloud `uplink/rate-limit.ts`, `uplink/host-records.ts:231` |
| Grant check before each account request | about 80 | solus-cloud `hooks.server.ts:124`, `auth/account-tokens.ts:59` |

The load follows hosts × clients × time, not work. From 03:00 to 09:00 UTC, when nobody used Solus, the delegation query still ran 357 times. Each registered host polls every 5 minutes, and a 304 answer runs all the queries first, because the ETag is a hash of the full body (`uplink/v1.ts:237`).

Each part made a sound local choice (immediate revocation, fresh policy). No part could know when a fact changed, so each one read it again. The code also moved away from plan 010, which says that the token refresh is "the one live check" and that tokens are checked offline.

All queries are fast (less than 0.2 ms). The problem is the shape of the load, not its cost today.

## 2. The model

Three rules:

1. **A token says who is calling.** It is checked in memory: signature and expiry.
2. **The query of each operation decides what the caller may do.** The access condition is part of the query that does the work. No row means no access.
3. **Events handle what a query cannot see.** Device sign-out and member removal. Nothing polls.

A credential is stored and used again, as in any API service. A client keeps a refresh token (its sign-in) and uses one access token for all requests until it expires. A host keeps its registration key and uses one host token. A host keeps one delegated token for each person it acts for.

## 3. Decisions

1. **Access conditions go inside the operation's query.** The shared SQL fragments are the only way to write them: `visibleTo` (`admission/access.ts:110`) for sessions and works, and one membership fragment for organization work. No separate access read runs before an operation.
2. **Session reads by id put `visibleTo` in their `WHERE` clause.** Methods in `RESOURCE_LOCATORS` that read no session row (diff, MCP apps, plans) keep one access query, run only when the method is called.
3. **Session events go to clients that opened the session.** Opening a session (its read) admits the client to the session's room (`RoomAdmissions`, `publishToRoom`). A share change or member removal checks again only the clients in that room. The per-event audience query for session events is deleted.
4. **The grant is the device's sign-in, and nothing more.** The refresh token stays: it keeps a device signed in, and the Devices page revokes it. The grant check on each request is deleted (`answerWithLiveGrant`, `isGrantAlive`, `live-grants.ts`, and the grant conditions in `readDelegation` and `readHostTokenFacts`). Client access tokens keep the `grant_id` claim, because the sign-out deny list (decision 9) names the device by it.
5. **A delegation is one row: (host, person).** It records consent: the person connected this host with their own token. It is written once (`Delegations.present`) and deleted when the person removes the host or leaves. `host_delegation.grant_id` is deleted. Signing out of a device no longer stops the hosts that it connected (a product change, accepted 2026-12-09). One exception stays: a sign-out on the desktop that is itself the host removes the owner from that host's memory, so that host stops acting for them (user decision, 2026-12-09). The delegation row stays, so the owner comes back at the next sign-in.
6. **A host keeps one delegated token for each person (RFC 8693 `act`).** The host makes it when it first needs it and uses it until it expires. The token endpoint checks the delegation row and the membership when it makes the token; that is the query that writes the claims, not a separate check. The check on each delegated request (`isDelegationLive`) is deleted. Cloud routes that a host calls for a person put the delegation and membership condition in their own query.
7. **Token lifetimes.**

   | Token | Life | Change |
   | --- | --- | --- |
   | Client access token (account and Solus API) | 1 hour | from 8 hours |
   | Host control token | 8 hours | none |
   | Delegated token | 8 hours | from 1 hour |
   | Client token for a host (token exchange) | 8 hours | none on desktop; web from 1 hour (`WEB_HOST_TOKEN_TTL_SECONDS` and its scope expiry are deleted) |
   | Refresh token | until revoked | none |

   Plan 010 chose 8-hour client tokens because a 5-minute token closed every socket. A socket now renews its token in place (`authRenew`, `ws-transport.ts:382`; `websocket.ts:497`), so the reason no longer applies.
8. **Member removal and user deletion need no token invalidation in the cloud.** Their next query matches no rows. The Solus API cannot read cloud tables, so the cloud sends it an in-process signal when a membership ends or a user is deleted. The Solus API then refuses that person's work for that organization until the person's tokens expire. The cloud is one process (`solus-cloud/CLAUDE.md`), so the signal is exact.
9. **Device sign-out is handled when it happens.** The cloud revokes the refresh token (as now), closes the device's sockets on the cloud, and keeps the device's `grant_id` in an in-memory deny list until its last access token expires. The Solus API receives the same signal (decision 8).
10. **The host rate limit is deleted.** It protected the database from host reads, which become rare. The other limits (mail relay, published apps, live activities) keep their counters, in a `MemoryCache` from `@solus/contracts/cache`. The `rate_limit` table is dropped in a later release, because solus-cloud migrations only add.
11. **Hosts call the cloud only for work.** `HostOrganizations` reads the standing when work starts (turn admission for organization work, an automation run, a webhook delivery, runner delivery), unless it read it in the last 5 minutes, and always when the cloud refuses a write. The always-on 5-minute timer and the 30-second refresh in the `hostOrganizations` RPC are deleted. The delegation list (`GET /v1/hosts/:hostId/delegations`) runs at boot and when a person connects, not after each standing read. A policy change reaches a host at its next piece of work.
12. **Clients read organization data from `HostFacts`.** `organizations` becomes a `HostFactKey`, loaded when a surface first reads it and updated by `host.organizationsChanged`. This serves the Run on picker and the host page on desktop, web, and mobile. `organizationsStore.statusByServer` (workspace-ui) and `readOrganizations` (mobile `host-access.ts`) are deleted.

## 4. What changes for each event

| Event | Cloud and Solus API | Hosts |
| --- | --- | --- |
| Member removed | At once: queries match no rows; the Solus API gets the signal | Host work for the person stops at the next write. A direct client connection to a host lasts until its token expires (8 hours at most). |
| User deleted | At once, as above | As above |
| Device signed out | At once: refresh token revoked, sockets closed, deny list | That device's host token works until it expires (8 hours at most) |
| Host removed | At once: delegation row deleted, so the host's queries fail | Not applicable |
| Session unshared | At once: `visibleTo` in reads; the room is checked again | Not applicable |
| Policy changed | At once for cloud reads | At the host's next piece of work |

## 5. Work

### Stage A: the Solus API (`solus`, `packages/server`)

1. Sort the session methods in `RESOURCE_LOCATORS` into those whose handler reads `session_records` or `session_transcripts` and those that do not. Add `visibleTo` to the reads of the first group and remove them from the separate gate. Keep the gate for the second group.
2. Send session events through rooms. Admit a client to `session:<id>` when it opens the session. On `ShareManager.onChanged` and on the removal signal, check the room's clients again. Delete the audience path for session events in `boot-solus-api.ts:105-107` and the `hasTranscript` access wrapper at `boot-solus-api.ts:121-123`; the personal-copy rule moves into the read.
3. Add the revocation input: an option of `bootSolusApi` that the cloud fills, with two events (membership ended: user and organization; device signed out: grant id). A small `Revocations` store keeps each entry until the longest token life has passed, and admission refuses a principal that it names.
4. For each read changed in step 1, a focused test shows that a caller who may not see the session gets no row. These tests replace the protection that the single gate gave.

### Stage B: Solus Cloud (`solus-cloud`)

1. Delete `answerWithLiveGrant`, `isGrantAlive`, and `live-grants.ts`. Each account route's query is limited to the token subject (most already are).
2. Delete `isDelegationLive` from `pendingAccountCaller`. Routes that a host calls for a person add the delegation and membership condition to their own query.
3. Delete `host_delegation.grant_id` and the grant conditions in `readDelegation`, `readHostTokenFacts`, and the delegation list.
4. Set the lifetimes of decision 7.
5. Delete `takeHostBucket`. Move `takeRateLimitToken` to a `MemoryCache`.
6. Send the revocation events to the Solus API (stage A step 3) from membership removal, user deletion, and device sign-out. On sign-out, also close the device's sockets.
7. Make the ETag of `readHostOrganizations` cheap or remove it. With decision 11, the endpoint is called only for work.

### Stage C: hosts (`solus`, `packages/server`)

1. `HostOrganizations`: add `fresh()`. It reads the standing when work starts, unless the host read it in the last 5 minutes, and always after a refused write. Remove the 5-minute timer and the 30-second rule in `organization-handlers.ts:49`.
2. `Delegations`: keep one token for each person until expiry; list delegations only at boot and when a person connects (remove `onRefreshed → hostDelegations.refresh()` at `boot-server.ts:2009`).
3. Runner delivery: a refused write reads the standing again and stops the person's work, as now. Delivery writes need no membership condition of their own: the Solus API refuses a removed person's writes (decision 8), and after the delegated token expires the token endpoint makes no new one.

### Stage D: clients (`solus`)

1. `HostFacts`: add the `organizations` key and its event.
2. workspace-ui: read organizations from `hosts.get(...)`; delete `organizationsStore.statusByServer`.
3. Mobile: read organizations from `HostFacts`; delete `readOrganizations`.
4. Client access token: 1 hour; confirm that sockets renew in place on desktop, web, and mobile.

### Stage E: documents

1. Plan 010: change decision 4 and the "one live check" text to this model.
2. `docs/plans/host-account.md`: decision 1 (no grant on the delegation), decision 2 (list only at boot and on connect; sign-out no longer removes the owner's hosts), decision 3 (tokens live 8 hours).
3. User documentation for the sign-out change.

## 6. Settled checks

- **The grant id of a sign-in stays.** `referenceId` is the device's sign-in id: it is set at sign-in (`sign-in-clients.ts:135`), kept across refreshes, written into tokens as `grant_id` (`sign-in-clients.ts:210`), and the Devices page groups by it (`grants.ts:37`). Nothing reads `host_delegation.grant_id` for it, so decision 5 does not affect it.
- **Web host tokens live 8 hours** (user decision, 2026-12-09).

## 7. Verification

- A focused test for each event in §4, at the lowest layer that shows it: a removed member's query returns no row; a revoked device's token is refused by the Solus API; a host with no delegation row is refused by a cloud route.
- A test that a session event reaches only clients in the session's room, and that an unshare removes a client from it.
- The query counts again with the PlanetScale query monitor, for the same kind of 30-minute use. Expected: the five sources in §1 fall by about 1,600 queries (over 40%), and the idle baseline falls to almost zero.

## 8. Repairs of 2026-12-10

An audit of every read found paths that did not follow decision 1. They are repaired. These are the shared fragments, and a new query uses one of them.

| Fragment | File | Decides |
| --- | --- | --- |
| `visibleTo(actor, kind, columns, now, action)` | `admission/access.ts` | A session, work, automation, webhook, turn, notification, or other record on a host and in the Solus API. The end date of a share counts for each kind of subject. A custom share counts only when it holds the action |
| `visibleSessionId(actor, id, organization)` | `data/links/visible-links.ts` | A record that names a session (a link, a child session, an artifact, a browser page). `visibleSessionIds(actor, ids)` in `data/sessions/session-records.ts` answers for a list of ids in one query |
| `readVisibleSessionTree(actor, rootId)` | `data/sessions/visible-session-tree.ts` | A session and its child sessions, in one recursive query. It leaves out a child that the person cannot see, and everything below it |
| `workspaceResourceVisibility` | `data/tasks/resource-visibility.ts` | A work, also through a session that holds it |
| `memberOf(subject, organizationId, role)` | solus-cloud `organizations.ts` | Any record of an organization in Solus Cloud: a member, or with `'admin'` an owner or an admin. It includes the delegation of a host that acts for the person |
| `visibleProject(subject, organizationId)` | solus-cloud `projects.ts` | A shared project: its creator, its team, or an owner or admin |

A query runs first with its fragment. Only when it answers no row, a second read chooses the error: hidden or missing (a refusal, with the same answer for both), or visible and empty (an empty answer).

`RECORD_READS_DECIDED_IN_QUERY` and `SESSION_READS_DECIDED_IN_QUERY` (`admission/access-policy.ts`) name the RPC methods that the gate does not check, because their query decides. Each other method of `RESOURCE_LOCATORS` keeps the gate.

These paths keep a separate access read:

- **Writes.** `visibleTo` decides only what a person sees. It has no rule for `edit`, `drive`, or `own`.
- **Session transcript reads on a host.** A new session has no row yet, and its state is in memory.
- **Methods that read no session row** (diff, MCP apps, plans): decision 2.
- **Attention and notifications** that name a session: a live session can have no row.
- **Agent tools.** `TOOL_ACCESS` is one table for reads and writes. A read tool also passes its actor to the query.

The session tree, session artifacts, and session links ask for `read.transcript`, as the session itself does. A browser page asks for the same on the session that owns it; a person who passes can watch the page, and only the owner of the page uses it (`browser/page-audience.ts`).

A write that waits for another host (`outbox_ops`) has an owner and an organization on its row. `outboxList` and `outboxAck` (`sync/outbox/outbox-store.ts`) put both in the query, so each person reads and changes only their own rows. A host administrator is not an exception. `outboxApply` uses the rights of the caller, and never the rights of the host owner. A refused write keeps its reason on the row. The migration `0041_outbox_owner` deletes the rows from before the change, because nothing says who made them. See `docs/issue-writes-between-hosts.md`.

The hook of Solus Cloud denies a `/v1` request early from the facts in its credential and its path (the README of `solus-cloud`). It reads no database for access and it never grants, so each query keeps all of its conditions.

In Solus Cloud, the audit log of an organization and its export use `memberOf(subject, organizationId, 'admin')`.

## 9. Risks

- **A missed condition is a data leak.** Decision 1 and the tests of stage A step 4 control this.
- **One process.** Decisions 8 and 9 depend on it. If the cloud ever runs more than one process, the signal must go between processes; that is work for that change, not for this plan.
- **Policy changes are slower on hosts.** They apply from the next piece of work, not to a run that is already going.
- **Sign-out no longer stops hosts.** Accepted product change (decision 5).
