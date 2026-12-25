# Remote architecture

Adapted from T3 Code's internal docs (MIT).

A client connects to each host directly over HTTP and WebSocket. LAN, Tailscale, an SSH forward, a public HTTPS address, and a Solus Cloud tunnel change how the client reaches the host. They do not change what the client can do there. A host that reaches another host uses the same client code as the apps.

## Identity is independent of the route

- A host keeps its host ID and identity key across restarts and address changes. Its [routes](../../packages/contracts/src/host-routes.ts) are a list of ways to reach it, each with a kind and a source. Routes a host advertises or that discovery finds expire when nobody sees them again; routes from pairing or typed by the user stay.
- **Routes are untrusted hints.** A plain-HTTP or user-added route must [sign a nonce](../../packages/contracts/src/host-identity.ts) with the saved identity key before the client sends credentials on it; a route that fails the proof gets no credential. After the welcome, the client checks the host ID again. A mismatch stops retries until the user pairs again ([host link](../../packages/client-core/src/host-link.ts)).
- A device that paired over HTTPS never sends its token over plain HTTP outside loopback, Tailscale, or an SSH forward. An HTTPS page cannot dial an `http:` route. A forwarded route works only from the machine that holds the forward.
- **Trust by network position is narrow.** Without a credential, a host admits loopback, its own Tailscale user's nodes (not shared nodes), and private LAN addresses only when the host trusts its local network ([trusted requesters](../../packages/server/src/transport/trusted-requesters.ts)). A request through the tunnel or a proxy, or one whose `Host` or `Origin` a web page [could forge](../../packages/server/src/transport/web-page-requests.ts), always needs a credential. A [cloud machine](../user/cloud-machines.md) trusts no position at all.

## Host-to-host links

[Remote hosts](../../packages/server/src/execution/orchestration/remote-hosts.ts) lets one host's agents work on another. It dials with the same `HostLink` and `WsTransport` as the apps, so route choice, identity proof, and retries behave the same.

- A host reaches others through the person's Solus account, a pairing, an introduction, or an SSH forward. A host on the saved list with no credential is listed but cannot be dialed. Organization members reach only account hosts.
- **Introductions need both sides.** A device connected as owner to two hosts [introduces](../../packages/client-core/src/host-introducer.ts) them, and hosts introduce each other through their links ([host mesh](../../packages/server/src/execution/orchestration/host-mesh.ts)). A refusal on either side stops automatic introductions; only an explicit **Introduce to** clears it. See [manage your hosts](../user/host-map.md).
- **Account tokens name the acting host.** The receiving host [admits](../../packages/server/src/admission/doors.ts) the person with the acting host as the device, so revoking that device cuts the link. Such a token cannot sign in to the host's MCP endpoint or approve apps.
- **Connections are per person.** The connection key includes the person and the organization, so two people's requests never share one host-to-host socket.
- A host never dials another host over a route that carries a token in clear outside the LAN.
- **Retries reuse the exchange ID.** The receiving host [returns the existing exchange](../../packages/server/src/execution/orchestration/session-exchanges.ts) for a repeated ID and refuses an ID another sender used. Issue writes have their own receipts; see [issue writes between hosts](./issue-writes-between-hosts.md).
- The receiving host applies its own policy to the permission mode a remote prompt asks for.

## Hosted web is a client

`app.solus.sh` and a locally served web client both connect from the browser straight to each host's route. The saved host list lives in the account when signed in, otherwise on the serving host or the device. Credentials stay in the browser.

- A [hosted pairing link](../../packages/client-core/src/pairing.ts) puts the host (a `*.ts.net` name only) in the query and the pairing token in the fragment, so the token never reaches the hosted origin. The [web client](../../apps/client/src/main.ts) removes it from history before pairing.
- An HTTPS page can dial only HTTPS routes: Tailscale Serve, a public HTTPS address, or the Solus Cloud tunnel.
- Solus Cloud answers for a managed cloud machine while it wakes or updates. The client sees `host-state` frames and keeps waiting with a longer grace instead of marking the host offline. A stopped managed machine is not dialed until it starts.
- A host stays registered at the Solus Cloud that registered it; see [Solus Cloud address](../user/solus-cloud-address.md).

## Previews run on the host

The [browser pane](../user/browser.md) runs on the host and streams frames over the host socket. `localhost` in it is the host's loopback on every client, so it needs no tunnel.

Desktop can also forward a host port to the user's own machine:

- The host issues a short-lived [ticket](../../packages/server/src/host/running-servers/tunnel.ts) for one loopback endpoint, bound to the requesting client. The ticket ends when that client disconnects or the host's policy turns preview tunnels off, so the client renews it after a reconnect. The host refuses its own control port.
- [Desktop main](../../apps/desktop/src/main/server-forwards.ts) listens on loopback and tries the same port number first, so URLs and callbacks still match.
- **A forward is a plain loopback port.** It has no owner check: any local process can use it while it lasts.
- Web and mobile cannot forward ports.

## Access and process ownership are separate

- Tailscale and the LAN only supply an address. Admission stays with the host.
- The host that added a machine over SSH [holds the forward](../../packages/server/src/remote-machines/forwarded-hosts.ts). Removing it stops the remote service only if Solus started that service and the user asks.
- Hosts outlive client releases. Clients read [advertised capabilities](../../packages/client-core/src/host-capabilities.ts) and parse host answers tolerantly instead of assuming the same version. For restarts, see [planned host restarts](./host-restarts.md).
