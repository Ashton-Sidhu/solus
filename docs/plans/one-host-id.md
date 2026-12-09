# One host id

A host has one id. The host gets the id one time, when it first exists. The id does not change. All parties use this id: the machine, the Solus Cloud `host.id`, the host list, `/health`, client keys, tokens, and DNS names.

## Problem

Before this change, one host had three ids:

1. The installation id of the machine: a random 32-character hex value in `server-keys.json` (`getInstallationId()`). `/health` reports it.
2. The cloud host id: a 16-character base32 value that Solus Cloud made at enrollment (`host.id`). DNS names and tokens use it.
3. A placeholder installation id for a machine that Solus makes: `managed:<hostId>`. The cloud kept it in `hosts.installation_id` until the machine enrolled. The machine did not replace it.

The clients compared the saved installation id with the id in `/health`. For a cloud host, `installationIdDecision` always returned `match`, so clients did not see the difference. The server check (`RemoteHosts.answersAsTarget`) did not have this exception. It compared `managed:<hostId>` with the real installation id, and the check failed.

Result (the "Bills" incident): an agent on a cloud machine asked another cloud machine to do work. The route check failed with `identity-mismatch`, readiness was `refused`, and the agent saw the host as `unreachable`.

## Rule

- A host has one id. Its format is `HOST_ID_PATTERN` (`/^[a-z0-9]{16,32}$/`) in `@solus/contracts/uplink`.
- A personal or registered machine makes its id at first boot (32 hex characters, `getHostId()`). It sends the id when it enrolls (`enrollHostRequest.hostId`). Solus Cloud uses that id as `host.id`.
- A machine that Solus makes gets its id from Solus Cloud. Solus Cloud makes the id when it makes the host row. The host worker writes it to `/data/.bootstrap/host-id`, and the supervisor gives it to the server as `SOLUS_HOST_ID`. At boot, the server reads `SOLUS_HOST_ID` one time (`readAssignedHostId`), removes it from the environment, and keeps it as its host id in `server-keys.json`.
- A machine has one owner. Two people on one machine use it as members. A second person cannot enroll the same machine again (`HostRegisteredElsewhere`).
- A system enrollment that sends a different host id than the id of its ticket is refused (`InvalidEnrollmentTicket`).
- A saved host matches `/health` only when the two ids are equal. There is no exception for a cloud host.

## What is deleted

- The `managed:` placeholder, the `hosts.installation_id` column and its two indexes (solus-cloud migration `0011_one_host_id.sql`).
- `installationId` on `DirectoryHost`. Readers use `hostId`.
- `installationIdDecision` and its cloud exception in `client-core/known-host.ts`.
- The second id on `HostTarget`, `ListedRemoteHost`, and `RemoteHost`, and the second self-id function of `RemoteHosts`.
- The pair `{ hostId, installationId }` in the cloud machine tools. They use one `hostId()`.

## Existing state

There are no users, so there is no backfill, migration, or compatibility code. The stored name changed from `installationId` to `hostId`, so the first boot of this version treats old data as follows:

- `server-keys.json` does not parse. The host makes new keys: a new host id and a new signing key. Tokens that the old key signed do not work, so each client and phone pairs again.
- `host-registration.json` names another host id. The host discards it and must enroll again.
- `host_list` rows do not parse. The host skips them (`host_record_unreadable`).
- Codebase roots do not parse. Each codebase stays, with no roots.
- Cloud machines that were made before this change must be made again. The developer deletes their old cloud rows.

## One name

The code, the contracts, the wire, and the stored files use one name: `hostId`. This includes `/health`, `server-keys.json` (`getHostId()`), `HostListing`, `KnownHost`, codebase roots, LAN discovery, pairing, introductions, and the SSH probe (`host_id=`). Where two names held the same value, one field stays: for example `HostDiagnostics` has `serverId` (the client key) and `hostId`, and mobile uses its registry key as the host id.

Server code and shared contracts call the id of the host that runs the code `localHostId` (`getHostId()`). Other names qualify another role, for example `rootHostIds` (the hosts of the roots of a codebase) or `forwardedHostId`.

## Test

A temporary test built `RemoteHosts` with a cloud host `cg77ybcczpzbdxw7` in the account directory and a `/health` stub. Before the change, a machine that reported the listed host id did not answer (the Bills failure). After the change, that machine answers, and a machine that reports another id does not answer.
