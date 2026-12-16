# Solus browser

## Claude in Chrome

When a new Claude Code session has Solus browser tools, Solus checks common
Chromium profiles on the host for the Claude in Chrome extension. If it finds
the extension, Solus enables it for that launch. Claude Code selects the
browser and can pair through Anthropic’s relay. The connected browser can
differ from the browser on the host.

To opt out, use `--no-chrome`, turn off the default in Claude Code’s `/chrome`
menu, or set `CLAUDE_CODE_ENABLE_CFC=0` in the launch environment or Claude’s
user or managed settings. Explicit launch options such as `--chrome` still
apply. Solus skips detection for resumed sessions, forks, and runs under
another operating system account.

## Browser start page

On desktop and web, select **Browser** in the project panel or from the **+** menu in an open pane.
In an open browser pane, press **Command+T** on macOS or **Ctrl+T** on
Windows and Linux. On mobile, open the browser and select **⋯ → New tab**.

Enter a web address or search Google. The start page shows up to six
links in each group. Favorites come first, then bookmarks for the current
project, then pages you recently visited in this profile. A link appears
only once. Each card shows a built-in site logo or the first letter of
the hostname. Solus does not send your history to an icon service.
Private tabs hide these groups.

## While a page loads

A progress bar at the bottom edge of the browser bar shows a page load on
desktop, web, and mobile. It moves fast at first, slows near the end, and
fills when the load ends. With reduced motion, it is a static bar.

The page shows as soon as its first document arrives, and its content
appears as it loads. The start page stays until that moment. During a
navigation, the previous page stays on screen until the next one arrives.
Before a page has content, its area is blank. A streamed page shows a
spinner until its first picture arrives.

## Browser support by host

The host runs the browser and stores its data. A web or mobile client can
use a browser on a different host. The table describes the code in this
release. Windows and Linux still need checks on real installations.

| Feature | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Personal and project bookmarks, history, recently closed pages | Yes | Yes | Yes |
| Copy or follow a Chrome, Edge or Firefox profile | Yes | Yes | Yes |
| Copy or follow a Safari profile | If macOS permits file access | Unavailable | Unavailable |
| Bookmark HTML import and export on desktop and web | Yes | Yes | Yes |
| Private tabs, duplicate tabs and find in page | Yes | Yes | Yes |
| Password fill on an Electron host | System encryption | System encryption | Requires a secure desktop keyring |
| Password fill on a standalone host | Requires Keychain | Unavailable with file storage | Requires Secret Service |
| System passkeys for arbitrary sites | Pending Apple approval and signed app tests | Windows Hello unverified | Unsupported |
| [Phone passkey by QR code](#phone-passkeys-in-a-macos-development-session) | Local desktop experiment only | Unsupported | Unsupported |
| Site permission controls | Electron host | Electron host | Electron host |
| Open HTTP and HTTPS links sent to Solus by the OS | Packaged app, unverified | Unavailable | Unavailable |

Open **⋯** for **Bookmarks and history**. On a new page, select **Private**
before you open an address. On an open page, the menu includes site
permissions, sign-in and tab actions. On desktop and web, select **Find in page**
to search the page. On mobile, use the search field in **Bookmarks and history**.

Mobile can control imports on the host. Use desktop or web for HTML files.
A streamed page uses the host's browser. It does not use the phone's passkeys.

### Bookmarks and history

Type in the address bar or the search box on a new page. Matching
bookmarks and recent pages appear below the field you use. Select a
suggestion to open it. Private tabs hide suggestions.

Open **Bookmarks and history**. Select **Bookmark page**. Choose **Personal**
or **Project**. You can edit the title, address, folder, description and
favorite setting. Use a slash between folder names. Favorites appear first.
A project bookmark appears in the project panel on desktop and web. The
bookmark belongs to you on this host. Other members of a shared project do
not get a copy. An agent in this project can request access to these links.
Check the URL for private parameters before you save it.

History and recently closed pages belong to one person, project folder and
browser profile on a host. Solus keeps up to 5,000 distinct addresses and
25 recently closed addresses per profile. It skips popups, private tabs
and common authentication URLs. Other addresses can contain
sensitive data. Select **History** and **Clear history** to remove both lists.
Reopening a page loads its address again. It does not restore form contents.

### Import bookmarks

1. As the machine owner, open **Import and sync**. On mobile, select
   **Imported** first. Select a browser profile on the host.
2. Select **Copy to personal bookmarks** for a single import. Existing
   personal bookmarks with the same URL keep their details.
3. To follow changes instead, select **Keep a read-only copy in sync**.
   Solus follows one profile at a time. Edit the originals in that browser.
   Solus reads the source again when it changes and when you reopen the
   library after a host restart. **Refresh** retries the import.
4. Select **Disconnect and remove copy** to stop updates and delete the
   synced copy. The original bookmarks and one-time imports stay in place.

If the host cannot read the profile, export bookmarks as HTML in the source
browser. Select **Import bookmarks from HTML** in Solus. To export from
Solus, select a bookmark collection and **Export HTML**. Import accepts
HTTP and HTTPS addresses with no embedded credentials. It keeps one entry
per URL in each collection. The limits are 20,000 entries per import,
16 MB for a Chrome, Edge or Safari file, and 1 MB for HTML. The import
does not copy saved passwords or change the source browser.

### Import cookies

A host administrator can copy cookies from a browser on the host into a
Solus browser profile. Agents that use this profile can then use your
signed-in accounts. Solus does not copy saved passwords.

1. On desktop or web, open the browser profile menu and select the cookie
   icon beside the destination profile. On mobile, open a regular tab in
   that profile and select **⋯ → Import cookies**.
2. Check the destination and select a source browser profile. If Solus
   needs access, open Settings on the host, allow access and select
   **Check again**.
3. Check the cookie count and select **Import**. Approve any Keychain
   prompt on the host. Reload open pages to use the imported cookies.

To remove the cookies, select **Clear browser data** for the destination
profile. This also removes other site data in that profile.

### Password autofill

**Use a test account.** Agents with access to this tab can read filled
passwords. Browser tools stay active in this tab and the rest of the profile.

1. Open the HTTPS sign-in page. Choose **⋯ → Passwords** in the current tab.
2. Check the site address. If you have a saved login, go to step 3.
   Enter a username and password and select **Save login**, or link an item
   with a password field from the Solus Vault. A linked 1Password item needs a
   working Vault connection. For a new account, **Generate and fill** saves
   the generated login before the site accepts it.
3. Select **Fill** for the account. Review and submit the form yourself.
   For a two-step login, select the account again at the password step.

Fill requires an explicit selection. It supports visible fields in the
main document at the saved HTTPS origin, including the port. It skips
cross-origin form actions. It does not inspect embedded frames or closed
shadow roots. Sites can read the fields you fill. Solus does not collect
passwords on form submission. To update a password, save the same username
again. Remove a login or choose **Never save on this site** in **Passwords**.
This setting does not delete existing logins.

The machine owner controls saved logins. The host stores them in its
protected secret store, separate from project bookmarks. Solus refuses
file-only storage and the Linux basic text backend. Deleting a custom
profile removes its browser logins, history and site data. Linked Vault
items stay in the Vault. **Clear browser data** signs out of sites and
keeps saved logins and history.

Close DevTools and stop recording this tab before you fill a password.

A private tab uses temporary site storage and skips history and saved logins.
Close its related tabs to discard the site data. Bookmarks you save and
files you download can remain. These controls apply to the Solus browser
tools. Use a trusted host and a trusted connection.

### Shortcuts

Use Command on macOS or Ctrl on Windows and Linux while the browser pane
has focus.

| Key with Command or Ctrl | Action |
| --- | --- |
| L | Edit the address. Use the arrow keys and Enter to choose a suggestion. |
| D | Save a bookmark |
| Y | Open history |
| T | Open a browser tab |
| Shift+T | Reopen the last closed address |
| F | Find text. Use Enter for next and Shift+Enter for previous. |
| Shift+R | Reload without the cache |

### Agent tools

Claude and Codex use the same browser tools. The host limits page actions
to the person who owns the page.

When the agent reports that browser work is complete, Solus shows the
title with the tool calls. Expand the turn to see it. If you hide tool
calls or successful calls, Solus hides the title. The reply stays visible.

| Tool | Access |
| --- | --- |
| `browser_capabilities` | Check the host and browser features. |
| `browser_tabs`, `browser_profiles` | Search ordinary tabs and list the profiles for a page. |
| `browser_bookmarks` | Request approval to list, search, save or remove bookmarks in the current project. |
| `browser_history` | Request approval to search a page's profile. Returns at most ten matches. |
| `browser_find` | Find text on the current page. |
| `browser_downloads`, `browser_permissions` | Inspect completed download details or site decisions. |

### Phone passkeys in a macOS development session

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

Solus supports a `largeBlob.read` request alone or with `prf.eval`. It
sends only the extensions the phone advertises. It checks the size of
the returned data and limits decompression to 1 MiB. The requesting page
can read the results through `getClientExtensionResults()`. Solus omits
PRF results from credential JSON. Other extension requests, including
writes, stay with Electron.

A site can reject sign-in if a required result is missing or if it needs a
browser-created credential object. After a phone response, the debug event
`browser_phone_passkey_extensions` in `dev.log` indicates whether Solus
received a request and a result for each extension. It contains no extension
values or account identifiers.

The helper passes the account identifier from the phone to the site as
`userHandle`. This value is distinct from the credential ID. If the site
supplies no list of allowed credentials, the helper rejects a response
without an account identifier.

Only the local desktop prompt displays the QR code. There is no agent or
remote client operation for the exchange. The helper checks the site's
domain and the allowed credential IDs. It requires user presence and
verification on the phone. The site must still verify the signature.
Test the full Bluetooth exchange and site acceptance on both iPhone and
Android before release.

### Passkey release checks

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

## Select menus in streamed browser tabs

Click or tap a native single-choice dropdown in an interactive streamed tab.
Desktop and web show the choices next to the control. The mobile browser and
loopback preview show a choice sheet. Choose an enabled option or dismiss the menu.
The menu closes when the page navigates or the viewer loses control.

The host sends the choices only to the client that clicked. It keeps one offer
per page and accepts an answer only from that client's stream. The offer has at
most 500 options, with labels of at most 150 characters. A removed or disabled
option cannot be applied. A page event tells the viewer when the offer closes.

The relay handles primary clicks and taps in the main document, open shadow
roots, and same-origin frames with untransformed coordinates. The relayed press
runs page handlers with synthetic events. A site that requires trusted events
can ignore them. Keyboard-opened popups, modified desktop clicks, cross-origin
or transformed frames, closed shadow roots, and larger lists use the existing
browser input path.
Multi-select lists and CSS base-select pickers are drawn inside the page.
Local desktop webviews use Chromium's own menus.

## Watch the browser page of another person

A browser page belongs to the person who opened it. Only that person can use it:
click, type, navigate, close, or record it. When the agent of a session opened
the page, the page also belongs to that session. You can watch the page when the
session is shared with you and the share lets you read the conversation. A page
that a person opened by hand belongs to no session, so only that person sees it.

A page that you can watch is in the page list with the label **Watch only**, and
the Browser pane shows this text: "This browser page is signed in as another
person. You can watch it, but only they can use it." The live picture has no
controls. The downloads of the page are not shown to you, and only the owner
takes a screenshot or a recording of the page.

When the share ends, the picture stops and the page goes away from your list.
When you close the tab of a page that you watch, the page stays open for its
owner. A person who cannot see a page gets the same answer as for a page that
does not exist.

A guest with a share link sees no browser pages. A host administrator can read
each session on the host, so they can also watch the pages of each session.

## Sign in to a streamed page

When a main document asks for HTTP Basic Auth on a standalone host, the
Browser pane shows the requesting origin and realm. Enter a username and
password, or select **Dismiss** to see the site's 401 response. A refused
password opens a new prompt. An unanswered prompt expires after one minute.
Navigating away also dismisses it.

The prompt works in the desktop and web streamed Browser panes and in the
interactive Browser and loopback preview on mobile. It covers the standalone
Chromium host. Electron-owned pages, proxy and subresource challenges, and
view-only previews have no Solus sign-in prompt.

Only the page owner can answer. Solus sends credentials once to Chromium for
the matching page, challenge and origin. Solus does not save them or put them in
agent transcripts. Chromium may reuse an accepted login in the browser profile
for its normal HTTP authentication scope. The prompt is disabled while raw
Playwright protocol or channel logging is enabled on the host.

## Captures in the conversation

When an agent takes a screenshot or a recording of a browser page, the
conversation shows it as a card. The host keeps a record of each card. After a
reload, a reconnect, or a restart of the server, the card is in the same place.
Another device that opens the session shows it too. The image or video stays
in the host's asset store.

When an agent marks browser activity complete, the conversation shows its title
beside a browser icon. Expand the row to see the completion status.

## Download a recording

On desktop and web, select **Download** on the recording's control bar. Solus
downloads the video to the device you are using.

## Make a short clip

During a recording, the agent pointer glides between targets. The click ring
appears when the agent presses the target. Desktop, web, and mobile playback
show the same movement in the saved video.

From the repository, run `bun run clip:recording <recording.mp4> [output.mp4]`
with FFmpeg on your path. The command writes a separate H.264 MP4 beside the
source by default, with `-clip` before the extension. Choose a new output name
for each clip. For still periods of at least one second, the clip keeps a short
hold and lead-in. Visible movement plays at its recorded speed. A page with
continuous animation can produce a clip as long as the source.

## Watch a recording

A recording shows in the conversation at the shape of the page it recorded. A
phone recording is tall and narrow; a desktop recording is wide. The control bar
floats over the bottom of the video. It stays while the video is paused and
goes away during playback until you move the pointer.

The control bar has Play, the time, a seek bar, speed, loop, mute, picture in
picture, **Download**, and **Full Screen**. A narrow video shows fewer controls;
**Full Screen** shows all of them. Hold the pointer over the seek bar to see the
time at that point.

Select the video, then use these keys:

| Key | Action |
| --- | --- |
| Space or K | Play or pause |
| ← and → | Go back or forward 5 seconds |
| J and L | Go back or forward 10 seconds |
| , and . | Go back or forward one frame (the video pauses) |
| < and > | Slower or faster |
| 0 to 9 | Go to that tenth of the video |
| Home and End | Go to the start or the end |
| M | Mute or unmute |
| R | Loop on or off |
| F | Full screen |
| P | Picture in picture |
| Esc | Go back to the message field |

The same control bar and keys apply to other videos in a conversation, such as
a video attachment.

## Attach a saved capture to chat

On desktop and web, select **Attach to chat** in the saved capture notification.
The same action is available in a chat's screenshot preview and recording card.
Attaching from the screenshot preview keeps the preview open.
On native mobile, open a screenshot and select **Add to chat**, next to the save
and share buttons. For a recording, select **Attach to chat** below it in the
conversation.
Solus adds the file to the draft of the chat where the capture began. You can
remove it from the draft or send it with your next message.

This action is available for captures made with a chat on the same host.
A browser recording stops after five minutes or as it approaches 50 MiB. The
saved video keeps the portion that fits. The agent gets the size limit when it
starts recording.

## Browser tabs

Each browser page is its own tab in the pane tab strip, beside Changes, Files,
and the other tabs. The tab shows the page title. Hover over it to see the
branch of the page. Close the tab to close the page. If an agent is using the
page, Solus keeps it open and offers "Close anyway".

Choose **+** › **Browser** to open a new page. The new page has one field:
enter an address to open it, or enter words to search Google. Below the field
are the pages that are already open and the dev servers that Solus found on
the host. The toolbar address bar also searches when the text is not an
address.

## Sign-in popups

When a page opens a popup window, for example a "Sign in with Google" window,
the popup opens as a new browser tab, linked to the page that opened it. The
popup can send its answer back to that page. When the popup closes itself, its
tab closes and the first page shows again. When the first page closes, its
popups close too.

A popup page always streams, on desktop as on web and mobile. On a standalone
host, every new window or tab that a page opens is a popup page.

## Links that open a new tab

On a desktop host, a link that opens a new tab (`target="_blank"`) opens a new
browser tab, and Solus shows that tab. The first page stays as it was. Close the
new tab to go back to the first page. Cmd-click (Ctrl-click on Windows and
Linux) opens the tab in the background. The new tab stays open when the first
page closes.
