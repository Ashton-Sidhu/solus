# Address sharing

A personal host can give its https address to its owner's account, so the owner's signed-in clients can connect it. The host asks first, and the owner can stop it (`docs/plans/host-availability.md`, decisions 10 to 15).

## Sub-features

- `address-unasked` shares nothing after a sign-in.
- `address-share` puts the address in the owner's directory, and in no other person's.
- `address-connect` lets a signed-in client connect with no pairing, and starts no session sync.
- `address-withdraw` removes the address on Not now and on Local only.

## How to get to it (user POV)

- Settings → Sharing & access → Availability → Share this computer's address.
- Web, on a cloud copy: Connect <machine>.

## Driving it with the Lab

Preconditions: `DOCTOR OK (cloud mode)`.

- Run `bun lab run address-sharing --cloud`.
- **Proof.** `summary.json` lists `address-sharing` with 0 failed checks.

## Gotchas

- The host's own loopback address admits a local process with no credential. Admission is checked through a small forwarder that adds the header of Tailscale Funnel.
- The scenario uses the host's public address setting. It does not run Tailscale, TLS, or a browser.
- Local only binds the host again, so the socket that asked for it closes.
