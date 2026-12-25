# Webhook addresses

A webhook takes requests at the host addresses that its owner chooses. Each address gives the webhook its own URL. All of them work at the same time: for example, a webhook can take requests from GitHub through Solus Cloud, from a script on your laptop through Tailscale, and from a tool on the same machine through localhost.

## Choose who can reach a webhook

Open **Settings → Webhooks** and select the webhook. Under **Addresses**, keep only the addresses you want to use. Copy the URL for the service that will call it.

- For a service on the same host, use localhost.
- For a device on your network, use the local network or Tailscale Serve.
- For an internet service, use Solus Cloud, Tailscale Funnel, or your [own public address](outside-apps.md#your-own-address).

A new webhook accepts all available addresses, including ones you add later. Once you remove an address, only the addresses you selected can receive requests. A Funnel address also accepts requests through Serve from your tailnet.

Keep the URL private. **Rotate the token** changes every URL for this webhook. Update each service that calls it.

If a request returns 404, check that the address is still enabled. **Send test** runs on the host and can succeed even when an external service cannot reach the webhook.
