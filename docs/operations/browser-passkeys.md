# Phone passkeys in a macOS development session

This experiment uses a passkey that is already on a nearby phone. It needs
no browser extension or Mac passkey store. Use a test account only. The
[hybrid transport library](https://docs.rs/webauthn-authenticator-rs/latest/webauthn_authenticator_rs/cable/index.html)
is incomplete and has not had a cryptographic security review.

From the repository root, compile the helper and start a desktop instance
with a disposable profile. The build script needs Rust, Cargo, curl, shasum,
tar and patch. It verifies the pinned library archive and applies the
user handle and extension patches in `build/phone-passkeys`. It leaves the
Cargo cache intact. Restart the desktop development app after installation
or a change to the Electron main process. If only the native helper changed,
the next sign-in attempt uses the rebuilt helper.

```sh
sh native/phone-passkeys/build.sh
profile=$(mktemp -d)
SOLUS_DATA_DIR="$profile" bun run electron-vite dev -- --user-data-dir="$profile"
```

1. Turn on Bluetooth and internet access on the Mac and phone.
2. Open an HTTPS site in a local Solus browser tab. Select the site's passkey
   sign-in button. Check the site address in the prompt at the center of
   the browser pane. You can use other panes while the prompt is open.
3. Select **Use phone** and permit Bluetooth access if macOS asks. Scan
   the QR code with the phone camera. Check the site on the phone and
   approve the request. The site receives the response in the same tab.
4. To use Electron's normal sign-in flow, select **Use browser** instead.
   To cancel, select **×** or press Escape in the prompt. The request also
   stops if you hide the browser tab, navigate away or let it time out.
   Start with `SOLUS_PHONE_PASSKEYS=0` to disable the experiment.

The prompt needs a recent user action in the focused page. It also works
in a direct iframe that has the same origin as the page and permission to
use passkeys. Navigation in that frame cancels the prompt. Cross-origin
frames, registration and automatic suggestions keep the normal browser
behavior.

A site can reject sign-in if a required result is missing or if it needs a
browser-created credential object. After a phone response, the debug event
`browser_phone_passkey_extensions` in `dev.log` indicates whether Solus
received a request and a result for each extension. It contains no extension
values or account identifiers.

## Passkey release checks

Solus uses system prompts. On macOS the organization's Apple Developer
Account Holder must [request the browser passkey entitlement](https://developer.apple.com/contact/request/macos-browsers-passkeys/)
for `com.solus.app`. After approval, add the
[managed entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.web-browser.public-key-credential)
to the main app signature. Embed the matching provisioning profile.
The packaged app checks for the profile and signed entitlement before it
configures [Electron platform passkeys](https://www.electronjs.org/docs/latest/api/app#appconfigurewebauthnoptions-macos).

Electron documents support for associated domains. Test registration,
sign-in, cancellation and denied access on an unrelated site before
claiming browser-wide support. Apple approval alone does not verify that
Electron uses the browser authorization API. Check Windows Hello on a
Windows host separately. A headless host has no supported system prompt.
