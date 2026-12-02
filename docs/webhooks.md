# Webhook addresses

A webhook takes requests at the host addresses that its owner chooses. Each address gives the webhook its own URL. All of them work at the same time: for example, a webhook can take requests from GitHub through Solus Cloud, from a script on your laptop through Tailscale, and from a tool on the same machine through localhost.

## The addresses

The host has these addresses. `HostAddresses` (`packages/server/src/transport/host-addresses.ts`) owns the list. Outside apps (`/mcp`, see [Use Solus in other apps](outside-apps.md)) read the same list, so an address that you set up once works for both.

| Address | Reach | The host has it when | URL |
|---|---|---|---|
| Solus Cloud | Internet | The host is linked to a Solus account and the forwarder serves it | `<Solus Cloud origin>/hooks/<hostId>/<webhookId>?t=<token>` |
| Tailscale Funnel | Internet | Tailscale Serve is on, with Funnel | `https://<name>.ts.net/hooks/<webhookId>/<token>` |
| Your own address | Internet | The host setting `publicAddress` is set (**Settings → Sharing & access**) | `<publicAddress>/hooks/<webhookId>/<token>` |
| Tailscale Serve | Tailnet | Tailscale Serve is on, without Funnel | `https://<name>.ts.net/hooks/<webhookId>/<token>` |
| Tailnet IP | Tailnet | The machine is on a tailnet and the host takes connections from other devices | `http://100.x.y.z:<port>/hooks/<webhookId>/<token>` |
| Local network | Local network | The host takes connections from other devices | `http://<LAN address>:<port>/hooks/<webhookId>/<token>` |
| Localhost | This machine | Always | `http://localhost:<port>/hooks/<webhookId>/<token>` |

The Solus Cloud URL keeps the token in the query, because the Cloudflare logs record paths and hide queries. Only the Solus Cloud forwarder holds requests while the host is offline (**Hold webhooks while offline**, in the host settings). For webhooks, Solus Cloud is always the forwarder, never the tunnel address.

Funnel and Serve are one mapping. With Funnel on, Solus lists the address once, as Funnel. A device on your tailnet that opens the Funnel address arrives without the Funnel header, so a webhook that takes Funnel also takes requests through Serve.

## Choose the addresses of a webhook

Open the webhook in **Settings → Webhooks**. **Addresses** lists the addresses that it takes, the widest reach first:

- Each address shows its reach and, for the owner, its URL with **Copy**.
- An address that the host does not have now shows what gives the host that address, for example "Turn on Tailscale Funnel in Settings → Sharing & access."
- **×** removes an address. **Add address** adds one that the webhook does not take.
- **Rotate the token** changes the token in every URL.

A new webhook takes every address. While it takes every address, it also takes an address that a later version of Solus adds; after you remove one, it takes only the ones in its list. An agent chooses them with the `addresses` field of `manage_webhooks`.

The webhook list follows the Settings host menu (**On {host}**, all servers by default; see [Settings host scope](plans/settings-scope.md)). The list and its **Reach** filter show the widest reach that a webhook has now: **Internet**, **Tailnet**, **Local network**, **This machine**, or **No URL**. The organization admin view shows the same reach.

When the URL that you copied last stops working (the host lost the address, or you removed it), the webhook shows **The URL you copied changed**.

## What the receiver does

The receiver (`packages/server/src/execution/webhooks/receiver.ts`) finds the address that a request came through (`addressSourceOf` in `packages/server/src/transport/web-page-requests.ts`), in this order:

1. The Solus tunnel, or a delivery that the forwarder proves: Solus Cloud.
2. The `Tailscale-Funnel-Request` header: Tailscale Funnel.
3. A `Host` or `X-Forwarded-Host` that names the host of `publicAddress`: your own address.
4. A loopback request through a local proxy (forwarded headers, or the machine's own MagicDNS name): Tailscale Serve.
5. Any other loopback request: localhost.
6. A peer in `100.64.0.0/10` or `fd7a:115c:a1e0::/48`: the tailnet.
7. Any other peer: the local network.

A request through an address that the webhook does not take gets the same `404 not_found` as an unknown webhook, and the host logs `webhook_address_refused`. The check comes after the rate limit and before verification. Send test from the host is not a request from outside, so it always reaches the receiver.

The tunnel and the socket address are facts. The proxy headers are not: a sender that reaches the host can send them. So the addresses limit where a URL works, and the token stays the credential.
