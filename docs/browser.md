# Select menus in streamed browser tabs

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

## Download a recording

In Solus desktop and web browsers that offer video downloads, open the
three-dot menu beside **Full Screen** and select **Download**. Solus downloads
the video to the device you are using.

## Attach a saved capture to chat

On desktop and web, select **Attach to chat** in the saved capture notification.
The same action is available in a chat's screenshot preview and recording card.
On native mobile, select **Attach to chat** on the capture in the conversation.
Solus adds the file to the draft of the chat where the capture began. You can
remove it from the draft or send it with your next message.

This action is available for captures made with a chat on the same host.
A browser recording stops after five minutes or as it approaches 50 MiB. The
saved video keeps the portion that fits. The agent gets the size limit when it
starts recording.
