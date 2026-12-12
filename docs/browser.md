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
