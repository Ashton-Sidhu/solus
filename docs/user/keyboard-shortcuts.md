# Change keyboard shortcuts

Open Settings, then Keybindings. Each row shows an action and its shortcut field.

- **Change a shortcut:** click the field, or focus it and press Enter. Then press the new keys.
- **Stop without a change:** press Esc, or click outside the field.
- **Remove a shortcut:** click the field, then press Backspace or click ✕. The field then shows **Add**.

Solus saves each change immediately. If Solus cannot store the change, the row shows **Not saved**.

A row that is different from the default has a reset button. Point at it to see the default keys. **Reset all** sets every shortcut to its default, and its message has an **Undo** button.

If two actions use the same keys, both rows show **Used by** and the name of the other action. Change or remove one of them.

## Mark the focused session read or unread

On desktop and web, open **Settings → Keybindings → Global → Sessions**. Assign keys to **Toggle session read / unread**. It has no default shortcut. The shortcut in **Notifications** stays separate.

With a conversation in focus, press the keys to change the read status of its latest completed or failed turn. Press them again to reverse the change. The change applies to your account on all devices. Child sessions keep their own marks.

You can also choose **Mark session read** or **Mark session unread** in the command palette. On mobile, you can use the command palette with a hardware keyboard or touch and hold a session in the list.

## Switch tabs in Insights and Workspace

On desktop and web, press **Tab** until the selected tab has focus. Press **Left Arrow** or **Right Arrow** to open the previous or next tab.

## Copy the link or path of the active pane

Press **Cmd+Shift+C** (**Ctrl+Shift+C** on Windows and Linux). Solus copies what the focused pane shows, and a message names what it copied:

| Focused pane | What Solus copies |
| --- | --- |
| Browser | The page URL |
| Issue | The issue link |
| Pull request, or its diff | The pull request link. With one commit selected in the diff, the commit SHA |
| Files | The full path of the open file, or of the folder that you clicked last |
| Changes | The path of the file in view, the same path as **Copy path** in its header |
| Conversation, sub-agent, goal, or threads | The link of that session |
| Any other pane | The link of the active session |

With touch, tap the link button at the top of the side pane. For the main conversation, touch and hold its row in the sidebar, then select **Copy Session Link**.

In the mobile app, the screen's menu has **Copy URL**, **Copy link**, **Copy path**, or **Copy commit SHA**. To copy a thread link, touch and hold the thread in the list, then select **Copy thread**. With a hardware keyboard on iPhone or iPad, press **Cmd+Shift+C**.

On Windows and Linux, **Stop agent** is **Ctrl+Shift+X**, because **Ctrl+Shift+C** copies.

## Shortcuts on each device

Shortcuts belong to one device. Desktop and web each keep their own. The mobile app has no shortcut settings.

## Open the desktop menu with the keyboard

On Windows and Linux, press and release `Alt` on its own, even when a browser page has focus. Use the arrow keys and `Enter` to choose an item, or press `Esc` to close the menu. Holding `Alt` while pressing another key or clicking leaves the menu closed.

On macOS, use the system menu bar.
