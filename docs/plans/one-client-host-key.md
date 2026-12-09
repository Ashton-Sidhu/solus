# One client key for a host

Status: plan. Follows `docs/plans/one-host-id.md`.

## Problem

A client keys each host by a `serverId` (`KnownHost.id`). Each host also has its own `hostId`. The two values are equal for every host except one: the desktop keys its own host as `'local'` (`LOCAL_SERVER_ID` in `client-core/known-host.ts`). Mobile has no such exception; its registry key is the host id.

Because of this one exception, client code keeps two kinds of id and converts between them. Each conversion has its own name, and some names do not tell which kind of id they hold:

- `KnownHost` has `id` and `hostId`. `HostListing` has `id` and `hostId`, and a rule that they are equal (`contracts/host-list.ts`).
- `hosts.device.id` is `'local'`, but `serversStore.local?.hostId` is the real id of the same host.
- `serverConnections.deviceHostId()` returns a `serverId`, not a host id.
- `projectListStore.hostId` returns a `serverId`, and `projectListStore.hostIdHere` changes it back to a host id.
- `HostDiagnostics` has `serverId` and `hostId`.
- `serverOfHost` (`session-continuations.store`), `serverIdByHost` (`FleetView`), `serverIdForAppSignIn`, and the `host.serverId === …` lookups in `codebasesStore` exist only to convert.
- `host-join.ts` and `host-catalog.ts` skip `LOCAL_SERVER_ID` and `deviceHostId` so that the desktop's host is not listed twice, once as `'local'` and once by its id.

## Facts

1. The desktop knows its host id before it makes the entry. `getLocalConnection` returns `{ port, token, hostId }` (`LocalConnectionInfo` in `contracts/host-api.ts`), and `localHost(local)` in `client-core/server-connection.ts` copies `hostId` but sets `id: LOCAL_SERVER_ID`. The boot order does not need `'local'`.
2. `KnownHost.local` already marks the desktop's own host. `serverConnections.localServerId()` finds it by that flag, and `hosts.device` reads it.
3. Mobile keys hosts by host id. The web client keys its serving host by its id (`setServingHostId` in `apps/client/src/main.ts`).
4. `LOCAL_SERVER_ID` has 79 uses in 30 files. They are of four kinds:
   - The id of the local entry: `localHost()`.
   - A default host when no host is chosen: `newChatLocation(LOCAL_SERVER_ID)` (`session.factories.ts`), `?? LOCAL_SERVER_ID` (`workspace.context.svelte.ts`, `desktop-attachments.svelte.ts`), and `catalog[0] ?? LOCAL_SERVER_ID` (`server-connections.ts`). On web this default names no host.
   - "Is this the desktop's own host" checks: `serverId === LOCAL_SERVER_ID` (`servers.store`, `prompt-composer.ts`, `prompt-dispatch.ts`, `desktop-updates.svelte.ts`, `isLocalHostOff`, and others).
   - Removal of the second entry for the same host: `host-join.ts`, `host-catalog.ts`.
5. Saved client state holds `'local'`. Saved tabs store `location.checkout.serverId` and `location.project.serverId` (`tab-persistence.ts`). Other saved state that is keyed by `serverId` must be found in step 1.

## Decision

- The key of every host on every client is its host id. The desktop's own host has `id: local.hostId`. `LOCAL_SERVER_ID` is deleted.
- "This is the desktop's own host" is the fact `KnownHost.local`, read through `hosts.device` (workspace UI) or `serverConnections.localServerId()` (client core). No code compares an id with a fixed value.
- A default host is an explicit choice: `hosts.device` when there is one, else the default host of `serverConnections`. It is never a value that may name no host.
- Because the key and the host id are then equal, the second field and every conversion are deleted: `KnownHost.hostId`, `HostListing.hostId` and its rule, `HostDiagnostics.serverId`, `serverOfHost`, `serverIdByHost`, `serverIdForAppSignIn`, `hostIdHere`, and the removal of the second entry in `host-join.ts` and `host-catalog.ts`. `isSavedHost` compares `saved.id` with `health.hostId`.
- There are no users, so there is no migration of saved client state. The developer clears the saved desktop state one time (step 1 gives the keys).

## Steps

1. Audit. List every saved client value that holds a `serverId`: `localStorage` keys on desktop and web, mobile storage, personal settings keyed by host, and caches. Write the list in this plan.
2. Make the key the host id. `localHost()` uses `id: local.hostId`. Replace the four kinds of `LOCAL_SERVER_ID` use as the decision says. Delete `LOCAL_SERVER_ID`.
3. Delete the duplicate fields and the conversions listed in the decision. Let the typecheck find each reader.
4. One name. After step 3, `serverId` and `hostId` on clients name the same thing. Rename `serverId` to `hostId` in client code (`apiFor(serverId)`, `runHost`, `RunLocation`, and others) in one change of its own. This is large and mechanical. It can wait, but until it is done, the two names stay as synonyms.

## Verification

- Typecheck of contracts, client core, workspace UI (with `svelte-check`), desktop, web client, and mobile.
- Desktop with its own host: open, switch tabs, restart, and see that each tab opens on the same host. Turn the local host off and on (`LocalHostSetting`).
- Desktop with no local host (`bootWithoutLocalHost`), web client on another machine, and mobile: a new chat opens on the chosen host, and no host is listed twice.
- A desktop whose own host is also in the host list and in the account directory: one row only.
- A Lab scenario with two hosts and a client (`verify-multiplayer` skill).

## Open questions

- If the desktop's data folder is reset, its host id changes and saved tabs name a host that does not exist. Today they say `'local'` and still open. Decide if a tab whose host is gone moves to `hosts.device` or shows the host as gone.
- `attachNativeBridge(host.id, …)` keys the native bridge by the entry id. Confirm that nothing in the desktop main process expects `'local'`.
