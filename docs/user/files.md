# Files

Open **Files** from the project panel, or select a file link in chat to open its preview.

On desktop and web, chat links open in a dialog so you can keep your diff in place. You can edit writable text files and Markdown right in the dialog. Changes save automatically. Press **Escape** to return to your diff, or choose **Open in pane** to keep the file beside chat. Turn off **Open chat files in a dialog** in **Settings → Chat** to open files directly in the pane.

Double-click inline code in a conversation to select the whole snippet. Turn off **Double-click to select inline code** in **Settings → Chat** to select individual words.

You can browse and preview files with paths up to 4,096 characters when the host file system supports those paths. Host file permissions and operating system limits still apply.

## Keep a file open in its own tab

A click in the **Files** tree shows the file in the tree's preview, and the next click replaces it. To keep a file open, open its context menu in the tree and select **Open in new tab**. The file opens in its own tab beside the tree, on the same host. The tree keeps its preview, so you can keep several files open, PDFs included. Select a tab to switch back, and close it from the tab strip. This is not available in a session window.

On a tablet, touch and hold a file in the file inspector and select **Open in new screen**. The current file stays one step back.

## Quote source lines in chat

Open **Files** from a conversation. In the source view, select text or drag across line numbers and choose **Quote**. On mobile, tap the first and last lines, then tap **Quote**. Tap **Cancel** to clear the selection.

Solus adds the complete lines, the file path on the host, and the line range to the draft in the original conversation. You can edit the draft before you send it. Quote is unavailable in partial or paged previews.

## Open a changed file in the diff

Right-click a file link in chat or touch and hold it on mobile. Select **Open diff** to show the file in the session changes. This action appears when the link matches a changed path in that session. A normal click or tap still opens the file.

## Copy a file to another app

On desktop, right-click a file in chat or the Files tree and choose **Copy file**. Paste it into a folder or an app that accepts files. Solus fetches the file from the checkout host, even when it’s on another machine. Paste within ten minutes and before quitting Solus. For files over 32 MiB, choose **Save file** instead.

To hide this action, turn off **Show Copy file in context menus** in **Settings → Chat**. These chat preferences apply on this device.

## Copy a file or folder path

Open the **Files** tree. On desktop or web, open the file or folder context menu. On mobile, touch and hold the row. Select **Copy path**. On desktop or web, you can also press **Cmd+Shift+C** (**Ctrl+Shift+C** on Windows and Linux) to copy the path of the open file or the last folder that you clicked ([Change keyboard shortcuts](./keyboard-shortcuts.md)).

In a chat, a file chip has the same actions: a file link, a path in inline code, or an `@` mention. On desktop, right-click the chip; the file actions are at the top of the menu, above **Copy** and **Cite**. On web, right-click the chip to open its menu. On mobile, touch and hold a file link or a path in inline code.

Solus puts the full path on the checkout host on your clipboard as plain text. If the checkout is remote, the path is on that remote host.

## Save a file

Use **Save file** in the chat link menu, in the Files tree menu, or in the preview toolbar. On mobile, use **Save or share** from the file link or the preview menu. The selected host sends the file through a signed asset URL. The client saves the bytes from disk, including when the checkout is on another machine.

On macOS and Windows, drag a conversation image into Finder, File Explorer, or an app that accepts files. This works for image attachments and assistant images, including files on a remote host. The drag limit is 10 MiB. Click the image to open its preview.

## Zoom in a PDF

On desktop and web, put the pointer over the part of the PDF you want to read. Pinch on the trackpad or hold **Ctrl** and scroll to zoom around that point. Scroll without **Ctrl** to move through the pages.

You can also use **Zoom out**, **Zoom in**, and **Fit to width** in the PDF toolbar. On mobile, pinch on the page.

## Find text in rendered Markdown

On desktop or web, open a Markdown file or attachment and select **Editor**. With focus in the preview or its toolbar, press **Cmd+F** on macOS or **Ctrl+F** on Windows or Linux. Type a phrase to see the current match and total. Press **Enter** for the next match, **Shift+Enter** for the previous match, or **Escape** to close Find.

Large files are read-only. Find shows **Searching…** while it reads the remaining sections. Selecting a match opens its section and scrolls to the text.

## Reading position

Desktop and web remember recent source and rendered Markdown positions for each file and session while the client runs. Large text previews also remember the current page. A link to a specific line opens at that line.

## Linked folders

A folder link can lead outside the checkout if the host gives you access to the target. Files keeps the link's name in the tree and presents its contents as read-only. Shared sessions limit file access to the shared checkout. Files skips links that would take you back into a folder already on the same path.

## Preview an image in a diff

On desktop and web, open **Changes** or **Uncommitted** and expand an image file with no text diff. Solus shows the current image from the selected checkout. Deleted images and historical diffs have no working-tree preview.

## Zoom in on an image or play a recording

In Files, pinch over an image to zoom. On desktop and web, you can also hold Ctrl and scroll over the image. Scroll without Ctrl to move around a large image. Click a fitted large image to show its actual size. Click a zoomed image to fit it again. On mobile, pinch to zoom and drag to pan. Tap to open the full-screen preview.

Solus treats `.m2t` and `.m2ts` recordings as MPEG transport stream video. It keeps `.ts` and `.mts` files as TypeScript. Playback depends on the player and the recording's codecs. Solus does not convert the video. If playback fails, select **Download** on desktop or web, or **Save or share** in the mobile Files menu. Open the file with a player that supports the recording.
