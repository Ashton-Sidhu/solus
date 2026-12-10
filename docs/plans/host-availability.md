# Host availability

A personal host has one of three availabilities. Only the owner chooses it. A sign-in on a client signs in only that client: it does not connect a host to the account.

## Problem

Before this plan, a sign-in on any client made each personal host of the person act for the person:

1. A signed-in client added each personal host in the person's cloud directory to its catalog and dialed it (`joinHosts` in `packages/client-core/src/host-join.ts`, `ServerConnections.startCatalogSupervisors`).
2. The dial sent the person's access token, and the host turned each verified token into a lasting grant (`Delegations.present`, through `onPersonToken` in `admission/doors.ts`, `authRenew`, `accountPresent`, and `LocalClientDoor.presentToken`).
3. With the grant, the host mirrored each personal session to Solus Cloud (the transcript mirror, the session pusher, and runner delivery).

A person who signed in once on the web, by accident, made their Mac send each transcript message to Solus Cloud. The desktop on that Mac said "signed out" the whole time (`host-account.md` decision 7: a grant that another client made stays).

## Vocabulary

| Term | Meaning |
|---|---|
| **availability** | What a personal host offers beyond its own desktop: `local-only`, `reachable`, or `connected`. Clients show it on the host's Access page. |
| **Local only** (`local-only`) | Only the desktop on the machine uses the host. `remoteAccess` is `off`. The host acts for nobody. |
| **Reachable from my devices** (`reachable`) | The default. Paired devices, and the owner's signed-in clients, can drive the host over a private network (local network or tailnet). `remoteAccess` is `private` or `any`. The host acts for nobody, so no session data goes to Solus Cloud. |
| **Connected to my account** (`connected`) | The host holds the owner's grant, and the cloud features run: the session cloud copy, runner delivery, settings and agent profile pulls, Insights, and cloud connections. |
| **account connection** | The owner's answer on the host: `unasked`, `not-now`, or `connected` (`HostAccountConnection`). It is kept in the host's `server-settings.json` as `accountConnection`. It is consent, not authorization: the cloud stays the only authority for the grant (`host-account.md` decision 1). |
| **found host** | A personal host in the person's cloud directory that the person's account has not connected on its clients yet. |
| **address sharing** | The owner's answer on the host to "Share this computer's address?": `unasked`, `not-now`, or `shared` (`HostAddressSharing`). It is kept in `server-settings.json` as `addressSharing`. |
| **shared address** | The one https address of a personal host that Solus Cloud keeps for its owner's signed-in clients. |
| **found host answer** | The account's answer to "<host> is available. Connect it?": `connect` or `not-now`. It is the personal setting `foundHostAnswers`, by host host id. |

Availability is derived: `connected` when the account connection is `connected`; else `local-only` when `remoteAccess` is `off`; else `reachable`.

## Decisions

1. **A token proves who sent a request. It never gives a grant by itself.** On a personal host, `Delegations.present` establishes a grant only when the account connection is `connected`. Otherwise it admits nothing new and returns `false`. The door still admits the owner's token for the request. A cloud machine is unchanged: its members' tokens make grants, as before.
2. **The list follows the connection.** On a personal host whose account connection is not `connected`, `Delegations.list` makes no cloud call and keeps nobody (`account.replaceAll([])`). A grant that the cloud still has is not used.
3. **Only the owner connects, explicitly.** `hostAccountConnect({ accessToken? })` sets the account connection to `connected` and presents the token. With no token, the host asks its desktop for one (`LocalClientDoor.renew`). If no grant results, the host keeps the earlier answer and the call fails with the reason. `hostAccountDisconnect()` sets the answer to `not-now`, removes the owner from `account` (the `onRemoved` effects stop the sync), and asks the cloud to delete the host's grant for the owner (`DELETE /v1/hosts/:hostId/delegations/:userId`, best effort). Both calls need `host.admin` (the owner, on the host or remote).
4. **The connection is remembered on the host.** After a restart, a `connected` host lists its grants as before. If the grant is gone (for example, the client that made it signed out), the host stays `connected` and takes a new grant from the next owner token that a client presents. The Access page shows "Connected · waiting for your sign-in" in that state. The answer changes only through decision 3.
5. **The default availability is Reachable from my devices.** The default `remoteAccess` is `private` (local network and tailnet `100.64.0.0/10`), for a new `server-settings.json` and for a file with no `remoteAccess`. A stored `off` or `any` is kept. The default account connection is `unasked`. A host that acted for its owner before this plan starts `unasked`, and the desktop asks once (decision 7).
6. **A client asks before it uses a found host.** A signed-in client does not add or dial a found host. It shows "<host> is available. Connect it?" with Connect and Not now. Connect adds the host to the catalog and dials it; it does not change the host's availability. The answer is the personal setting `foundHostAnswers`, so each client of the account keeps it. Not now hides the question on every client; the host stays in **Settings → Hosts → In your account** with a Connect action. A host that this client has a pairing for, the device host, and an organization cloud machine are never found hosts.
7. **The desktop asks once for its own host.** When the desktop on a personal host is signed in and its host's account connection is `unasked`, it shows "Connect this computer to your account?" ("Your sessions on this computer will sync to Solus Cloud.") with Connect and Not now. Connect calls `hostAccountConnect()`; Not now calls `hostAccountDisconnect()`. A sign-in on the desktop still registers the host, so other clients find it (decision 6), but it does not connect it.
8. **Two places show and change the availability, on every client.** **Settings → Sharing & access** has an Availability section first on the page, for the chosen host (`HostAvailabilitySection`): Local only, Reachable from my devices, Connected to my account. **Settings → Solus Cloud → Account** has **Your hosts**: each host with its account line and, on desktop and web, the same choice (`HostAvailabilitySelect`); on mobile, each row opens Sharing & access for that host. Local only sets `remoteAccess` to `off` and disconnects. Reachable sets `remoteAccess` to `private` when it is `off`, and disconnects. Connected connects with the client's token; a client that is not signed in shows "Sign in to connect". A remote client does not offer Local only. The Remote access row keeps only "Private networks only" and "Anyone who can reach this host", and shows when the availability is not Local only.
9. **One page for Solus Cloud.** "Account & sync" is the first tab, **Account**, of **Settings → Solus Cloud** (Account, Cloud hosts, Organization, Policy). The settings route `account` still opens it. Mobile names its page **Solus Cloud** too.

10. **Three separate choices.** To know about a host, to copy its sessions, and to reach it are different. A sign-in only makes the host known. `accountConnection` governs the copies. `addressSharing` governs the address. One answer never changes another.
11. **A host asks before it shares its address.** While the answer is `unasked`, the host sends no address. After the account connection question has an answer, the desktop asks one time. It shows the exact address and who can reach it. Share calls `hostAddressSharingSet({ shared: true })`; Not now calls it with `false`. **Share this computer's address** in the Availability section changes the answer later, on every client. Both calls need `host.admin`.
12. **The address is one that the host has already.** It is an https address from Tailscale Funnel, the owner's own public address, or Tailscale Serve, in that order (`shareableAddressOf`). Solus does not turn on Serve or Funnel to share an address. There is no Solus relay.
13. **The host owns the shared address.** It sends the address with its own control token (`PUT /v1/hosts/:hostId/address`), and sends it again when the address changes. It withdraws the address on Not now, on Local only, and when Tailscale HTTPS is turned off. It keeps the address when Tailscale does not answer for a short time. A failed send shows its error and is tried again after 30 seconds, up to each 10 minutes. When the registration ends, the cloud deletes the address and the answer is `unasked` again.
14. **An address gives no access.** The host admits only its owner's account token, a paired device, or a guest link. A connection through the address makes no grant and starts no session sync (decision 1).
15. **A client offers Connect only when it can dial.** `FoundHost.isReachable` is true when the directory has an address that this client can open. A found host with no such address shows how to share it, and **Check again**. It stays in the list after the answer `connect`.

## Known limit

"Private networks only" does not stop Tailscale Funnel. Funnel sends its requests from the same computer, and the rule reads the address of the socket. The Access page shows "Public on the internet" and **Turn off Funnel** while Funnel is on.

## Changed decisions

- `host-account.md` decision 2 (Establish): an establish happens only on a connected personal host, or on a cloud machine.
- `host-account.md` decision 7 (Sign-out follows the client): unchanged for the desktop's own grant. A grant that another client made no longer appears on a host that is not connected (decision 2 here).
- Plan 018 decision 9 ("Sign-in is the consent"): stays true for a client's own settings and agent profile. It is not true for a host: a host syncs only when it is connected.

## Surfaces

- **Server:** `host/settings.ts` (`accountConnection`, default `remoteAccess`), `host/account.ts` (`connection` in the state), `sync/delegations.ts` (decisions 1 and 2), `transport/handlers/uplink-handlers.ts` (connect and disconnect).
- **Solus Cloud:** `DELETE /v1/hosts/:hostId/delegations/:userId` and `PUT /v1/hosts/:hostId/address`, with the host's control token. The directory gives a personal host's shared address as its one route. Deploy Solus Cloud before the hosts: an older one refuses the address, and the host shows the error.
- **Contracts:** `HostAccountConnection`, `connection` in `HostAccountState`, the two RPC methods with permissions and planes, and `foundHostAnswers` in `PERSONAL_SETTING_SCHEMAS`.
- **Client core:** `host-availability.ts` (`hostAvailabilityOf`, shared by every client); `joinHosts` leaves out found hosts; `HostCatalog.foundHosts()` lists them with their answer; `HostCatalog.setFoundHostAnswers`.
- **Desktop and web:** `hostAvailabilityStore`, `HostAvailabilitySection` first on Sharing & access, `HostAvailabilitySelect` in Solus Cloud → Account → Your hosts; the found host and own host notices (`host-availability-prompts.ts`); `FoundHostsSection` in Settings → Hosts.
- **Mobile:** `HostAvailabilitySection` first on Sharing & access (Local only needs the desktop on the host), Your hosts on the Solus Cloud page, and `FoundHostsSection` in Settings → Environments.
- **Address sharing:** `host/address-sharing.ts` (server); `host-address-sharing.ts` and the fact `addressSharing` (client core); `HostAddressSharingRow` (desktop and web, and mobile); the notice in `host-availability-prompts.ts` (desktop only). The Lab scenario is `address-sharing`.
- **Providers:** none. Claude and Codex are not affected.
