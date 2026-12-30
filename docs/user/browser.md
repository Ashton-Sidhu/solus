# Solus browser

## Agent actions

On desktop and web, go to **Settings → Tools → Browser** to choose which
browser tools agents can use. If you previously disabled any operation in
a combined tool, that tool stays off until you enable it. Enabling it allows
every operation in the group.

**Browser actions and file uploads** includes clicking, typing, pressing keys,
scrolling, hovering, selecting options, dragging, uploading files, finding text,
waiting for page content and answering dialogs. **Browser bookmarks and history**
requires approval. An agent should search history only when you ask.

The agent can target controls by reference from `browser_snapshot` or by
Playwright locator. If a reference expires, the agent needs a new snapshot.
For a canvas or other area without individual controls, the agent can click
or hover at a specific point.

When the agent waits for text, the text can be on the page or inside a visible
embedded frame, including a frame from another site. Waits for an element or a
URL check only the page itself.

Files must be on the browser host. When targeting a file input directly,
the agent can use paths relative to its working directory. If the page
already opened a file picker, the agent can supply absolute paths or cancel
the picker.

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

Enter a web address or search Google. The host runs the browser and stores its data, even when you connect from another device.

Open **⋯** for **Bookmarks and history**. On a new page, select **Private**
before you open an address. On an open page, the menu includes site
permissions, sign-in and tab actions. On desktop and web, select **Find in page**
to search the page. On mobile, use the search field in **Bookmarks and history**.

Mobile can control imports on the host. Use desktop or web for HTML files.
A streamed page uses the host's browser. It does not use the phone's passkeys.

### Take control of a page

Select **Take control** on the browser toolbar or above the page on mobile.
Solus lets the current action finish and cancels queued input. Only your
viewer can use the page until you select **Release control** or disconnect.
Other viewers can still watch. Agents can still read the page, take
snapshots and wait for text, an element or a URL. Use a private tab for
information that agents must not see.

If an agent opened the page, only that session can act on it after release.
Other regular pages become available to agents again. Each change of
control cancels old element references. The agent needs a new snapshot
before it uses an element again.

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
| = | Zoom in the page |
| - | Zoom out the page |
| 0 | Reset the page zoom |

To control the browser from the conversation or from a separate session window, see [Control the browser panel](./keyboard-shortcuts.md#control-the-browser-panel).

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
for its normal HTTP authentication scope.

## Captures in the conversation

By default, an agent reads page text and controls without taking a screenshot.
For a visual check, the agent can request an image with `includeImage: true`.
To keep the full PNG, ask the agent to save the screenshot (`save: true`).
Attaching a screenshot to an issue or pull request also saves it.

When an agent saves a screenshot or a recording of a browser page, the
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
picture, **Copy frame**, **Download**, and **Full Screen**. A narrow video shows fewer controls;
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
| C | Copy the current frame |
| Esc | Go back to the message field |

The same control bar and keys apply to other videos in a conversation, such as
a video attachment.

**Copy frame** puts the picture you see on the clipboard as a PNG at the video's
full size, without the control bar. You can paste it into the message field. In
the desktop app, you can also right-click a video and select **Copy video
frame**, which copies the frame at the size you see. **Copy frame** is not available for a video that loads from another
site, or in a browser that opened Solus over plain HTTP from another device.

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

## Site permissions

When a site asks for camera or microphone access, check the site address before choosing **Allow**. On macOS, you may also need to grant system access.

On desktop, open **Site information and permissions**. On mobile, choose **Site permissions** in the tab menu. You can block access or choose **Ask** to decide again on the next request. Close the page to stop an active stream. These controls require a desktop host.

## Close a page

If an agent is using a tab, Solus keeps it open until you confirm **Close anyway**.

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
