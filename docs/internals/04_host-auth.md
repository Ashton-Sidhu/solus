# Host authentication

Adapted from T3 Code's internal docs (MIT).

The host issues its own credentials and checks every request against them. Solus Cloud signs short-lived access tokens that a linked host also accepts, but the Solus Cloud tunnel is only a route: a request through it still needs a credential. See [SECURITY.md](../../SECURITY.md) for the overall scope.

## Who can connect

- **Admission turns a credential into a principal.** [Admission](../../packages/server/src/admission/doors.ts) yields an owner (local, or through a Solus Cloud grant), an organization member, or a guest. A personal host admits only its owner and guests; organization members are admitted only on cloud machines and the Solus API.
- **The socket credential travels in the first frame.** A WebSocket client sends its credential in the first `hello` frame; HTTP callers send a bearer header. A bearer without a dot is a paired session token. Anything else is verified as a Solus Cloud access token, signed by keys the cloud publishes and addressed to this host. A host that is not linked refuses those tokens.
- **The handshake grants no authority by itself.** Every RPC method is classified with a [permission](../../packages/contracts/src/permissions.ts) or a resource action, and [`assertRpcAccess`](../../packages/server/src/admission/access-policy.ts) checks it on each call against what the principal holds. Clients hide what a principal lacks; the server stays authoritative.

## Pairing

- **A paired device is the host's owner.** Pairing issues no scopes and cannot narrow a grant. Narrow access exists only for guests and outside MCP apps.
- **One-time tokens, hashed session tokens.** A pairing token and its six-digit code live in memory, expire quickly, and are spent on first use. Exchanging one at `/pair` issues a [session token](../../packages/server/src/admission/auth.ts); the host stores only its hash and returns the raw value once. Device listings expose labels and times only. A session token unused for its lifetime stops working; `/auth/refresh` keeps it alive.
- **Only a local owner can mint a pairing.** Minting needs `host.local.reach`, which a Solus Cloud grant does not include and a managed host never grants. A host policy can turn pairing off, and cloud machines and the Solus API do not serve the pairing routes. Neither does the tunnel.
- **Reading the data directory is owning the host.** `/pair/open` accepts [admin headers](../../packages/contracts/src/admin-auth.ts): an HMAC over a recent timestamp and a nonce, keyed by the signing key in the data directory's `server-keys.json`. `solus pair`, [`scripts/agent/pair.ts`](../../scripts/agent/pair.ts), and the desktop app when it [attaches to a running server](../../apps/desktop/src/main/running-host.ts) use them. The desktop checks the host's identity proof before it pairs.
- **A device can ask instead.** `/pair/request` starts a [pairing approval](../../packages/server/src/admission/pair-approvals.ts) that the owner accepts in the app after comparing a check code.

## Trust without a credential

- **Loopback binds trust local callers by default.** A server bound to loopback does not require credentials unless configured to; any other bind does, and so does every host that is not personal ([bind-policy.ts](../../packages/server/src/transport/bind-policy.ts)). The desktop renderer still connects with a real owner token that the main process issues and keeps encrypted.
- **Trusted addresses are the owner.** When credentials are required, [trusted addresses](../../packages/server/src/transport/trusted-requesters.ts) still skip them: loopback, the host's tailnet, and the private LAN when "trust local network" is on. Such a caller is the full local owner. Cloud machines and the Solus API trust no address.
- **A local proxy makes remote callers look local.** Requests through the tunnel, Tailscale Serve or Funnel, forwarded headers, or the configured public address always need a credential. So does any request whose `Host` does not name this machine or whose `Origin` differs from `Host`, which stops DNS rebinding ([web-page-requests.ts](../../packages/server/src/transport/web-page-requests.ts)).

## Guests

- **A guest link is not a login.** It is a random secret on a share entry ([share-manager.ts](../../packages/server/src/sharing/share-manager.ts)). The host keeps a hash to look it up and keeps the secret itself so editors can copy the link again; share listings return it only to editors and owners.
- **Guests read one session.** A guest connects with the secret in `hello` and gets read permissions plus the link's actions. File and diff reads are confined to the shared session's [checkout](../../packages/server/src/data/sessions/guest-path-scope.ts). A guest never starts a turn; its messages become suggestions ([sharing](../user/sharing.md#what-a-link-lets-people-do)). A visit is capped in length and by the link's expiry.
- **Ending a link ends its guests.** Replacing or stopping a link disconnects the guests that used it at once, and a timer ends them when the link expires.
- **Links travel only over private or authenticated routes.** A link is offered through the Solus Cloud tunnel or the tailnet, never a plain LAN address ([share-routes.ts](../../packages/server/src/sharing/share-routes.ts)).

## MCP clients and agent tools

- **Outside apps sign in with OAuth.** Apps such as Claude Desktop or Cursor reach `/mcp` through an authorization code with PKCE ([mcp-oauth.ts](../../packages/server/src/transport/mcp-oauth.ts)). Client registration is stateless: the client id is a signed record of the app's name and redirect addresses, so unauthenticated callers cannot grow host state. A person approves the app at read, write, or full access, never raw permissions ([outside apps](../user/outside-apps.md)). The app token is stored hashed and acts as the person who approved it.
- **`/mcp` refuses web pages.** [The endpoint](../../packages/server/src/transport/mcp-endpoint.ts) rejects any request that carries an `Origin` header. An app approved by an organization member stops working on a personal host and when the member loses access.
- **Every tool declares its access.** [`TOOL_ACCESS`](../../packages/server/src/execution/agents/tools/tool-access.ts) gives each Solus tool a permission or a resource action, and the type check fails until a new tool has one. Calls are checked against the person who started the turn, or the app's approver. Outside apps get only the tools listed in `APP_TOOLS`, each marked read or write; a tool that needs approval also needs full access.
- **A run token carries no authority.** Agents inside Solus call the same `/mcp` with a per-run bearer that only selects a [run binding](../../packages/server/src/execution/agents/tools/agent-tool-endpoint.ts); the binding carries the tools, the permission mode, and the person. See [providers](./03_providers.md#process-setup-and-security-boundaries).

MCP servers that agents call are a separate concern; see [MCP account identity](./mcp-add-server.md).

## The host is the filesystem boundary

Projects are organizational boundaries, not filesystem sandboxes. A person with file permissions can read and write paths outside project folders. Only guests are confined, to the shared session's checkout.

Signed asset URLs are bearer credentials for one file: an HMAC over its path, expiry, and type, keyed by a secret in the data directory ([assets.ts](../../packages/server/src/data/assets/assets.ts)). Uploads are pinned by device and inode, so a replaced file is not served. Only stored assets are served as HTML pages, under a restrictive content security policy. Minting needs `host.use`, which guests lack. A URL lives for one hour. For a stored image the expiry is rounded up to the hour, so repeated mints give the same URL and the browser reuses its copy; that URL lives for less than two hours. A URL is not tied to who minted it, so it stays valid until it expires even after that device is revoked. The same secret signs outside-app client ids, so replacing it invalidates every registered client and outside apps must register again before they can sign in.

## Secrets

The [vault](../../packages/server/src/transport/handlers/vault-handlers.ts) belongs to the machine's owner: every vault method refuses anyone else, and cloud machines and the Solus API have none. A secret an agent asks for with `request_secret` reaches its tools as a [one-time reference](../../packages/server/src/execution/sessions/secret-requests.ts) bound to the requesting session, so the value never enters the transcript.
