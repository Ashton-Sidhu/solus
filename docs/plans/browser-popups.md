# Browser popups

Status: implemented (2026-12-01).

## Problem

Many sign-in libraries (Firebase `signInWithPopup`,
Auth0 `loginWithPopup`, MSAL, Google Identity Services) open a popup with
`window.open(url, name, features)`. The opener page stays open and waits for
a `postMessage` from the popup, or watches `popup.closed`. Before this plan,
the desktop driver loaded the popup address in the opener's guest and refused
a blank popup. The opener lost its state, the popup had no `window.opener`,
and the sign-in stopped. The standalone (Playwright) host did not track a
popup at all, so nobody could see it.

Passkeys are out of scope. Electron has no passkey window of its own, and the
only native option (`app.configureWebAuthn` with Touch ID) needs a team-signed
keychain group and makes new device-bound passkeys. A custom Solus prompt and
test passkeys were built and then removed (2026-12-01): the product does not
want a custom passkey UI.

## Vocabulary

- **popup page** — a browser page that another page opened as a new window
  (`window.open` with window features). It has an `openerPageId`.
- **opener page** — the page that opened a popup page.

## Decisions

1. **A popup is a browser page.** The registry makes a page for it, with the
   opener's profile, owner, viewport, and appearance, and `openerPageId`. Every
   client and every agent sees it and drives it with the same verbs. One page,
   one surface, one owner stays true.
2. **A popup page keeps its own guest.** Chromium made that guest with the
   opener relationship. A client must not move it into a `<webview>`, because
   that makes a new guest without `window.opener`. So every client streams a
   popup page (`shouldUseNativeBrowser` is false for it). On desktop the guest
   is a hidden window, the same as a headless page.
3. **Only window popups become popup pages on desktop.** Electron tells the
   disposition. `new-window` (a `window.open` with features, including a blank
   one) becomes a popup page. A `target="_blank"` link (`foreground-tab`,
   `background-tab`) still loads in the same guest, as before. Playwright does
   not tell the disposition, so on the standalone host every new page with an
   opener becomes a popup page.
4. **The pane follows the popup.** When a popup page opens from the page that a
   client shows, the client shows the popup page. When the popup page closes
   (`window.close()` or the user), the client shows its opener page again.
5. **A popup page closes with its opener.** A sign-in popup with no opener
   has no use. When the opener page closes, its popup pages close.

## Surfaces

| Surface | Popup pages |
| --- | --- |
| Desktop pane | streamed, pane follows |
| Web client | streamed, pane follows |
| Mobile | streamed, viewer follows |
| Agents | `browser_status` lists `popup of` |

## Contract

- `BrowserPage.openerPageId?: string`
- Driver: `BrowserGuestEvents.popup(popup)`, with `BrowserPopup` and
  `BrowserPopupListener`.
