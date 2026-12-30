# Chat composer

## Text editing

Use **Command+Z** on Apple devices or **Ctrl+Z** on other devices to undo.
Add **Shift** to redo. On mobile, use a hardware keyboard. Each draft has
its own edit history. You can switch between a new session and an existing
session, then return and undo a deletion. Sending or clearing a draft resets its history.

Select list items and press **Tab** to indent them or **Shift+Tab** to move
them back. A selected child moves with its selected parent. Solus updates
the numbers in ordered lists and keeps the selection in the composer.

## Default model for new sessions

In **Settings → Sessions**, open **Default model**. Use the same picker as in
the composer to choose a provider, model, and reasoning level. For models that
support fast mode, you can set it in the picker too.

Solus saves a model for each provider. New sessions use your last choice in
Settings, even if the model catalog changes. Changes in a session do not
change your default. Existing sessions and saved drafts keep their selections.
If you have not saved a model, Solus uses the provider's built-in default.
To return to that default, select **Reset** on desktop or web, or **Use
built-in default model** on mobile.

## Send and open the next session

In an idle session, press **Cmd+Enter** on macOS or **Ctrl+Enter** on Windows
and Linux. You can change this shortcut in **Settings → Keybindings**.
On a phone or tablet, press and hold **Send**, then select **Send
and open next session**. A normal send keeps the current session open.

After the host accepts the reply, Solus opens the next eligible session in
sidebar order. It skips completed and snoozed sessions. After the last session,
it opens a new draft. A failed send keeps the current session open. New drafts
and busy sessions keep their existing send, background, queue, and steer actions.

## Steer Claude Code while subagents work

Choose **Steer** to give Claude new instructions while it waits for subagents.
Solus asks Claude Code to move those subagents into the background. They keep
working and report back when they finish. If background tasks are disabled,
Claude reads your message after the foreground work finishes.

## Session actions

On desktop and web, `Option+Shift+Q` (`Alt+Shift+Q`) opens the session actions
above the composer. The search field gets the focus. Type to filter, use the
arrow keys to move, and press Enter to run an action. Escape or the same
shortcut closes the list, and the focus goes back to the composer. A click
outside the list closes it and leaves the focus where you clicked. The composer
stays open while the list is open.

## Linked pull requests and issues

On desktop and web, the session action row above the composer shows the
session's linked pull requests and, beside them, its linked issues, at the
right end of the row. These are the same chips as in the session sidebar. With
one issue, select the chip to open the issue. With more, the chip opens a menu
of every linked issue. Right-click a chip to open its menu at any time. In the
menu you can open an item, open it on the web, or unlink it.

The chips show and hide with the action row. In a narrower pane they show only
their icons, and in a narrow pane they do not show.
Open the session actions (`Option+Shift+Q` or `Alt+Shift+Q`) to find each link
there, for example **Open issue ENG-12**. Enter opens a chip, the arrow keys
move in its menu, and Escape closes it. The focus then goes back to the
composer. The mobile composer does not have these chips: the session list shows
the issue badge.

## Run on

When you change **Run on**, the folder or project stays selected. Solus uses
the matching checkout on the destination host when it has one. On mobile, if
the destination has no matching checkout, the draft stays on the current host.

To select a host, wait until it is connected and ready to run a session.

A new session opens on your usual host. If that host has no provider it can
run (none installed, enabled, and signed in), Solus opens the session on
another connected host that has the project and a ready provider. This also
happens when **Balance new sessions** is off. Hosts set to **Manual only** are
not chosen. A host you pick yourself is always used.

When you open **New project** from the composer, it starts with the host
selected in **Run on**. Use the same picker to change the machine before
you create the project.

## Search for names with spaces

You can type a file, folder, or session name with its spaces in the composer
picker. For example, type `@Foreign Subsidiaries` to find a folder with that
name. On desktop and web, type `#` for sessions, plans, and other references.
On mobile, `@` finds sessions too.

After the first space, the picker shows only names and paths that contain
the text you typed. If there are none, the picker closes and your text stays a normal
message. On desktop and web, press **Esc** to close the picker yourself.
This follows the [T3 Code picker change](https://github.com/pingdotgg/t3code/pull/64672).

## Mention a repository

Type `@` and part of a repository name in the composer. The project suggestions
come from the Git section for this session, including repositories under
**Show more**. Select a repository to insert its folder path. If the session
uses a worktree, the link points to that worktree.

## Insert skill instructions

Type `:` at the start of a line or after a space. Type part of a skill name,
then select a skill. On desktop and web, use the arrow keys and press Enter
or Tab. Press Esc to leave the text as typed. On mobile, tap the skill.

Solus lists local skills for the selected agent on the run host. This includes
skills in the session folders. The instructions replace the typed token and
remain editable. Solus omits the YAML header. You can send the message after
the file loads. If the file is missing, empty, or too large, the draft stays
unchanged. Slash commands keep their usual behavior.

## Model picker

The model picker uses the provider list from the host you choose in **Run on**.
If a provider is unavailable on that host, you cannot select its models.

A provider is unavailable when its program is not on the host. On a host where
each person runs turns on their own login (a cloud machine, or a host that an
organization shares), a provider is also not usable until you connect it. The
host gives this answer for the person who asks, with the same rule that refuses
a turn, so desktop, web, and phone show the same state.

You can still select an agent that you have not connected. Its icon in the
picker's agent rail has a lock. When you select it, a connect panel takes the
place of the models and reasoning levels: "Connect <agent>", the account to sign
in with, a sign-in button, and "Paste a token". The sign-in is the one that
Settings and `/login` use, with its code steps and errors. When the host says
that the agent is connected, the panel changes into the models. The picker shows
the panel only after the host has answered, never from a guess.

While the composer's agent is not connected and no turn runs, the send button
says "Connect <agent> to send". It starts the same sign-in and opens the panel.
You can keep typing; Enter opens the panel and does not send. On the phone, the
model sheet keeps that agent's models and offers "Connect <agent>", and the send
button does the same. The phone leaves out an agent that it cannot use for any
other reason.

New users start with Claude Code. If the selected provider is unavailable on
the host, Solus checks Claude Code, Codex, then Google Antigravity. It uses
the first available provider and its saved model or built-in default.
This does not change the provider you saved in Settings.
A chat that you put on another provider to connect stays on it. When you
connect or disconnect a provider, Solus updates the picker and the send button.
On a cloud machine, a provider that you connect on your account's Connections
page shows when you come back to Solus.

## Rich text

Paste or drop linked text into the chat composer to keep the link label and
destination as a Markdown link. This works for HTTP, HTTPS, and email links
when the source supplies both HTML and matching plain text. The plain text
supplies the spacing and line breaks.

Use **Paste as Text** to insert the original text. Text copied from an HTML
code sample stays literal. Text pasted into Markdown code also stays literal.
Solus reference chips and media use the existing clipboard rules.

On mobile, rich text needs a native paste or drop that supplies both formats
in one item. Some keyboards and apps supply only plain text.

On desktop and web, drag a draft from the session sidebar into the composer
to insert a session chip. Click the chip to open the draft. When you send a
message with the chip, the agent gets the draft text if the draft is still
unsent. After the draft starts, the chip points to its conversation.

## Attachments

The size limit of an attachment depends on the connection to the host:

| Attachment | Host on this machine, or direct over the local network or Tailscale | Other connections |
| --- | --- | --- |
| Image | 10 MB | 10 MB |
| Video | 2 GB | 50 MB |
| Other file | 2 GB | 10 MB |

The 2 GB limit applies to desktop, web, and mobile. A direct connection uses the
private local network address of the host, its Tailscale address, or Tailscale
Serve. A device signed in to your Solus account moves from the Solus tunnel to
one of these on its own when it can reach the host there. The Solus tunnel,
Tailscale Funnel, an SSH host, a custom public address, and a proxy keep the
usual limits. Guests also keep them. The host finds the connection
type again for each upload.

Solus streams a large file to the disk of the host. The host accepts the file
only when at least 1 GB of free space stays after the upload. Uploads that run
at the same time reserve their space. If an upload stops, the host deletes the
incomplete file, and **Retry** on the attachment starts the upload again from
the beginning. The host stops an upload that sends no data for two minutes.

On desktop, a Full access session on this machine can use a local file
reference when the host cannot receive an upload. Pick or drop the file,
or paste it into the composer. Paste also accepts a path when the file
exceeds the upload limit or the desktop cannot paste its image format.
The reference is editable before you send. Large files that the desktop
can attach directly still use the normal attachment chip.

A remote host, web browser, or mobile device uses the existing attachment
flow. The composer needs a real desktop file to insert a path. A screenshot
copied to the clipboard can contain only image data.

The Linux desktop app under WSLg can attach a Windows screenshot, for
example a snip from Win+Shift+S. WSLg does not give the image to Chromium,
so a paste of the snip has no data. When you press Ctrl+V or select
**Paste** in the context menu and the paste has no data, the desktop app
reads the image from the Windows clipboard with `powershell.exe`. It reads
only once for each paste, and only while the same window has focus. It does
not change the clipboard or write a temporary file. If you change to a
different draft during the read, Solus does not attach the image. This
needs `powershell.exe` on the WSL path. The first read can take a moment.
This follows the [T3 Code WSLg paste fix](https://github.com/pingdotgg/t3code/pull/60912).

Use **Attach files** on desktop and web or **Choose Files** on mobile to
attach WAV, MP3, M4A, Ogg, audio-only MP4, or audio-only WebM files.
When you send a message or steer a live turn, Solus checks the files and
the active Codex model. If the model accepts audio, Solus sends valid
recordings in attachment order and keeps their paths in the prompt.

Video and unrecognized files keep their paths only. Solus sends only paths
if the model lacks audio support, the model list is unavailable, or the
valid recordings total more than 50 MiB. The size limit of each uploaded
file in the table above still applies.

An attached Jupyter notebook (`.ipynb`) keeps its path. When you send a
message or steer a live turn, Solus also gives each agent the
`application/json` value of a display output that has no `text/plain`
value, or only the `<IPython.core.display.JSON object>` placeholder.
Values such as `false` and `null` stay. An output with real plain text
keeps that text. Solus does not show this added text in the conversation.
Each value has a limit of 2,000 characters, all values together have a
limit of 8,000 characters, and Solus skips notebooks over 10 MiB. See the
[T3 Code notebook change](https://github.com/pingdotgg/t3code/pull/59485).

An attached Word (`.docx`) or PowerPoint (`.pptx`) file also keeps its
path, and the agent gets the file's text as Markdown: headings, bold and
italic, lists, tables, links, text boxes and speaker notes. SmartArt text
appears where the page or slide draws it, as an outline in the diagram's
own order. Hidden text, hidden shapes and hidden slides stay out. Each
file has a limit of 50,000 characters, all files together have a limit of
100,000 characters, and Solus skips files over 16 MiB. Solus does not
show this added text in the conversation.

In **Settings → Chat**, **Resize image attachments** is on by default on
each device. Solus limits new JPEG and PNG attachments to 2,000 pixels on
the longest side. Turn it off to keep the original dimensions of tall
screenshots and photos. Solus can still shrink files over 10 MiB to fit
the upload limit. A provider can apply stricter limits. Restoring a stashed
prompt keeps the image as it was when you attached it.

On mobile, select **Take Photo** to use the camera. Solus asks for camera
access the first time. If you deny access or have denied it before, Solus
opens its app settings. Enable **Camera** (under **Permissions** on Android),
then return to the composer and select **Take Photo** again.

On mobile, a spinner replaces the attachment button while the picker prepares
your selection. When the photo library returns the images, the composer shows
a preview and upload progress for each image. Pasted images and photos use
the same preparation tile.

On desktop and web, a paste of 100 or more line breaks, or of 32 KB or more,
becomes a chip instead of text in the composer. The chip shows immediately, with the first
line of the text and its number of lines (or its size, for one long line).
Click the chip to read the start of the text. From there, select **Insert as
text** to put the full text at the cursor and remove the chip, **Open file** to
see it in the file pane, or copy it. If the upload fails, the chip stays in the
draft with **Retry**. Use **Paste as Text** (Shift+Cmd+V or Ctrl+Shift+V) to
skip the chip. On mobile, pasted text always goes into the composer as text.

Open an attached file from the draft or the sent message to preview it.
JSONL transcripts, SubRip and SAMI subtitles, CoffeeScript, and JSON5 open as
source text. Subtitle tags, code, and JSON5 comments appear as written.

Shell scripts, TSX, MDX, CommonJS TypeScript, Perl, awk, and csh can be
previewed even when the Linux file picker supplies a generic or ambiguous
file type. Desktop and web show MDX as source. Native mobile also offers a
Markdown view.

Files and chat attachments show animated PNG (`.apng`) files as images.
Animation depends on the image viewer on the device. Solus sends the original
image bytes to the agent as PNG.

Solus shows an attachment as text when its name or file type is unknown, for
example `BUILD`, `service.thrift`, `captions.vtt`, `run.out`, or a file with
no extension. Before it shows the text, Solus examines the first bytes of the
file. It shows UTF-8 and UTF-16 text, also with ANSI color codes. If the bytes
are binary data, the preview shows no text. On mobile, Solus then opens the
file in the file viewer. On desktop and web, the preview says that it cannot
show this file type. A UTF-16 file is read-only in the preview.

Open an image in a conversation and select **Add to chat** from the preview
toolbar or menu. Solus adds the current image to the draft and keeps the
preview open. Move to another image in the gallery to add that image. Adding
the same image again keeps one copy in the draft.
On desktop and web, a double click on an image only opens the preview. The
second click does not select a control in the preview.

On desktop and web, open an image in your draft and select **Annotate** (D).
The bar below the image changes to the drawing tools: **Draw** (D), **Arrow** (A), **Text** (T), **Erase** (E), a
color palette, and **Undo** (Cmd/Ctrl+Z). Select **Done** to save, or
**Cancel** to go back to the image without the marks. Drag to draw an arrow. To add a
label, click its location, enter text, and press Enter. The text field opens
at the pointer and looks like the label: a white note with dark text, so it
stays readable on any image. While you type, a ring in the mark color shows the
note.
Clicking somewhere else on the image also keeps the label. Press Escape while
entering a label to discard that label.

On mobile, tap an editable image in your draft to open the editor. Touch and
hold it to preview the image. Drag to draw an arrow or tap the image to place a text
label. Select **Add label** to keep the label. The label starts where you
tapped, in the same style as on desktop and web.

Select **Done** to replace the draft image with a PNG that includes the
marks at the original pixel size. **Cancel** discards the marks. If the
save fails, the draft keeps the original image and the editor keeps the
marks so you can try again.

In the desktop composer, select **Add → Attach folder…** when the session
runs on this machine. The attachment shares the folder path with the agent.
The folder and its files stay on disk. Remove the folder chip to omit the
path. Remote sessions and clients without a shared filesystem use **Attach
files** to upload individual files.

To save a video from a conversation on desktop or web, select **Download** on
the video's control bar. If the video is narrow and the bar has no
**Download**, open the video in **Full Screen** first. In a web browser, a video
from a host on another address opens in a new tab: use the browser's own save
command there. On mobile, touch and hold the video tile and select **Save or
share**.

## Pasted API keys

When you paste a line that is a known API key, on its own or as `NAME=value`, the composer keeps the key out of the draft and shows it as a chip above the text. This occurs on desktop, web, and mobile. The other lines of the paste stay in the draft. Detection knows the formats of OpenRouter, Anthropic, Claude Code tokens, OpenAI, GitHub, Google, Groq, xAI, Hugging Face, Perplexity, Replicate, Stripe, npm, Linear, SendGrid, and Slack. It can miss other formats and keys inside a sentence. Public variables, such as `VITE_*` and `NEXT_PUBLIC_*`, stay in the draft.

- Select a chip to see the value, rename the key, or remove it. Two keys cannot have the same name.
- **Secure key** (or **Secure all**) saves each key in a private file on the host and puts its name and file path in the message. The agent's commands can read the file for 24 hours, like a `request_secret` answer with file delivery. The key does not go into the transcript.
- **Paste as is** puts the full key in the draft after you confirm.
- On desktop and web, ⇧⌘V (Ctrl+Shift+V) pastes as text and does not look for keys.
- You cannot send while a pasted key waits on the chips. Secure or remove it first.
- Keys on the chips are only in the memory of this client. They are not in the saved draft, and they go away when the client reloads.
- A host that is older than this feature cannot secure keys. Paste them as is or remove them.

## Attach a secret from the vault or 1Password

On desktop and web, select **+** → **Attach secret…** to give the agent a credential that you keep in the vault or in 1Password. The item shows only for the owner of the host, because the vault is theirs alone.

- Type to search vault items and their fields, for example `github token`. Each field is its own row. Use ↑ and ↓ or the pointer to choose one, then press Return to attach it. Return attaches the secret and does not send your message.
- **Attach as** is the name the agent sees, for example `STRIPE_SECRET_KEY`. Solus suggests one from the item and field. Edit it before you attach.
- **Use a 1Password reference** takes a secret reference such as `op://Private/Stripe/credential`. In 1Password, use **Copy Secret Reference** on a field. If 1Password is not connected, connect it from there. Escape goes back to the vault search.
- When you attach, the host reads the value and saves it in a private file, as **Secure key** does. The picker shows an error when the host cannot read the value, for example when 1Password finds no item. The secret then shows as a chip above the text. Hover over a chip to see where it came from.
- When you send, the message gets the name and file path of each chip. The agent's commands can read the file for 24 hours. The value does not go to the client, the transcript, or the log.
- Remove a chip with its **×**. Chips are only in the memory of this client, as pasted keys are.
- A host that is older than this feature does not show the item.

## Generate a clip with Sound

In a Codex chat, type `/sound` followed by what you want to hear and how
long it should last. For example, try `/sound A two-second camera shutter
click with a short echo`. The OpenAI Sound plugin must be installed and
enabled for the Codex account on the session host.

Open **Sound WAV** in the tool results and select **Play**. Solus saves
the clip on the host so you can play it again when you reopen the chat.

## Record an audio attachment

The composer uses dictation by default. To attach the sound itself, turn on
**Raw audio** in **Settings → Voice** on this device. The waveform button
appears when the selected model accepts audio and you can attach files.
Other models keep the dictation button. Text fields still use dictation.

Select the waveform and allow microphone access. Select the check mark to
add the recording to the draft, or select the cross to cancel. You can add
more recordings, text, and files before you send. Raw audio does not use a
dictation model or the automatic send setting for transcripts.

Desktop and web save a WAV file on the session host when you finish recording.
You can press Escape to cancel. If you select Send during recording, Solus
waits for the upload to finish. Mobile saves an M4A file in the local draft
and uploads it when you send.

## Voice dictation

During dictation, the recording controls replace the composer toolbar.
You can scroll through a long draft while you record. On desktop and web,
the live transcript appears at the cursor. Scroll back to the end of the
preview to follow new words again. On mobile, an expanded draft stays
visible above the controls.

Select the check mark to finish or the cross to cancel. On desktop and
web, you can also press **Esc** to cancel. Canceling leaves the draft
unchanged. If you switch sessions, the transcript stays with the original
draft and Solus cancels any pending send.

If the desktop voice model download stops, Solus saves the bytes it has
downloaded. Retry from Voice settings, or restart Solus to resume the download.
If the download server requires a full transfer, Solus starts that transfer
from the beginning. Solus checks the model before it makes dictation available.

## Change reasoning effort

With the composer focused, press **Ctrl+Shift+comma** to lower reasoning
effort or **Ctrl+Shift+period** to raise it. Use Control on a Mac too.
On mobile, use a hardware keyboard. Each press moves one step through
the levels available for the selected model. The shortcuts stop at the
first and last levels. On desktop and web, you can change the shortcuts
in **Settings → Keybindings**.

## Read a long reply from the start

Turn on **Settings → Chat → Open at the last user message**. This personal
setting is off by default. When you reopen a session, Solus shows the
last prompt above a long reply. A saved reading position or a search
result takes priority. Short replies stay at the end as new text arrives.
If the latest turn has no loaded user prompt, Solus stays at the end.
You can still load earlier messages.
