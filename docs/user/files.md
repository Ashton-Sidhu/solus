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

In a chat, a file chip has the same actions: a file link, a path in inline code, or an `@` mention. On desktop and web, right-click the chip, or focus it and press `Shift+F10` or the context menu key. If the chip is in selected text, **Cite** and **Copy** are below the file actions. On mobile, touch and hold a file link or a path in inline code.

Solus puts the full path on the checkout host on your clipboard as plain text. If the checkout is remote, the path is on that remote host.

## Save a file

Use **Save file** in the chat link menu, in the Files tree menu, or in the preview toolbar. On mobile, use **Save or share** from the file link or the preview menu. The selected host sends the file through a signed asset URL. The client saves the bytes from disk, including when the checkout is on another machine.

### Save several files or a folder

On desktop and web, select more than one row in the **Files** tree. Hold **Cmd** (**Ctrl** on Windows and Linux) and click to add or remove a row, or hold **Shift** and click to select a range. Then choose **Save** in the preview toolbar or in the context menu of a selected row. To save one folder, open its context menu and choose **Save folder**.

Solus saves the selection as one zip archive. A folder includes the files that the tree lists in it, so files that Git ignores are left out. If the host cannot read some of the files, Solus saves the rest and names the ones it left out. Click any row without a modifier key to end the selection.

On macOS and Windows, drag a conversation image into Finder, File Explorer, or an app that accepts files. This works for image attachments and assistant images, including files on a remote host. The drag limit is 10 MiB. Click the image to open its preview.

## Copy spreadsheet cells

On desktop and web, Excel workbooks and CSV or TSV files open as tables. For a workbook, choose a sheet above the grid. Drag across cells to select a block, or select one cell and hold **Shift** while you select the opposite corner or press an arrow key. Select a row number or a column letter to take the whole row or column. On a touch screen, tap a cell and drag the dot in its corner.

Press **Cmd+C** (**Ctrl+C** on Windows and Linux) or select **Copy cells**, then paste into a spreadsheet. Rows, columns, and empty cells keep their place, and text with tabs, quotes, or line breaks stays in one cell.

In a copied block, text that a spreadsheet would run as a formula, such as `=A1+B1`, gets a leading apostrophe. Signed numbers such as `-5` do not. A single cell copies exactly as it is in the file.

To edit a CSV or TSV file, change **Preview** to **Source** in the toolbar. Delimited files larger than 1 MB open as text pages.

## Preview Office files, notebooks, and audio

On desktop and web, macro-enabled Office files (`.docm`, `.xlsm`, and `.pptm`) open like other Office files: you see the text, sheets, or slides. Solus does not run or show macros. PowerPoint slideshows (`.ppsx`, `.ppsm`) and Office templates (`.potx`, `.potm`, `.dotx`, and `.xltx`) open the same way.

PowerPoint decks and templates open in a slide overview on desktop and web. Speaker notes appear beneath their slide in the overview. Click a thumbnail to present from that slide. The audience sees only the slide. A slideshow file opens directly on its first slide. During the show, click or press **Space** to advance, use the arrow keys to move in either direction, or swipe on a touch screen. Press **B** to blank and restore the screen. Press **Escape** or choose **Slide overview** to return to the slide you were presenting.

A Jupyter notebook shows each code cell with its saved output. Select **Output** to collapse or expand it. JSON and GeoJSON appear as formatted text; Solus does not draw GeoJSON on a map. LaTeX appears as its source when the output has no other form.

Select an audio file to play it, including `.wave` recordings, `.m4b` audiobooks, and `.m4r` ringtones. Playback depends on the audio formats that your browser or device supports. Files with copy protection do not play.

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
