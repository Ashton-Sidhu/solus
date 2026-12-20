# Current session actions

On desktop and web, press `Cmd+K` or `Ctrl+K` while a conversation has focus. The **Current session** group shows the actions available for that conversation. If two conversations are open, the actions apply to the pane with focus.

Use **Snooze session** to choose a preset or set a date and time. You can also search for a preset, such as **Snooze tomorrow**. Use **Wake session now** to end a snooze. **Complete session** marks the session as completed. Use **Reopen session** to make it active again. **Archive session** removes it from your list. Open an archived conversation from session search and use **Restore session** to return it to your list. Pin and archive actions apply to your own list.

When a snooze expires, the blue alarm shows **Woke**. Open its menu and choose **Dismiss reminder** to clear the reminder without opening the session. Choose a snooze time to set a new reminder. On mobile, tap **Woke** or choose **Dismiss reminder** in the session menu.

On mobile, use the session list menu for pin, snooze, wake, settle, un-settle, and archive. An open completed session also shows **Reopen** in the pill above the composer. Use the Archive screen to restore an archived session.

To find an archived session, open **Settings → Sessions → Show archive** on desktop or web, or **Settings → Archive** on mobile. Search by session title, project name, folder path, or host name. On desktop and web, press `Escape` in the search field to clear it. Select **Restore** to return a session to your list.

When you complete the session you are reading, Solus opens the next active session in the list. At the end of the list, Solus goes back to the first active session. If you complete a different session, the current conversation stays open.

When a reply finishes, a check appears on its session row. Select the session in the sidebar, with a keyboard shortcut, or from search. The server marks that reply as read for you after 0.25 seconds, even if the conversation is still loading. A second selection keeps the first deadline. A newer reply keeps its own check.

Selecting a parent clears its check and its children's completion checks, whether the group is open or closed. Opening the group with its arrow clears only the children's completion checks.

If a reply arrives while you are already in the session, the server clears its check after the latest reply has been visible and focused for 0.25 seconds. If you select **Mark unread**, the session stays unread until you select it again. Your devices get the same read state from the server.

A failure stays visible until you select **Dismiss error** or start another turn. If you are reading earlier messages, select the down arrow to reach the error. An approval request or rate limit stays visible until it ends. Solus skips the completion alert for a snoozed session or a reply you read during the five-second notification delay.

Completing a session also completes the sessions it started, including their children. This applies across hosts and with closed tabs. If a child host is unavailable, reconnect it and try again. The parent stays active until the child updates succeed.

You can complete, reopen, archive, or restore a session when its host is offline. The row moves at once. The change stays on this device until then, also after a restart. Other devices show the change after the host gets it. When the host reconnects, Solus completes the sessions that the session started. If one of them is on another host that is offline, Solus tries again at the next connection. An undo before the host reconnects cancels the change. If the host refuses the change, the session returns to its previous place. On desktop and web, a message also tells you.

Select a session title to open its conversation. Select the child count or arrow to show or hide its children. Each group stays open or closed when you switch conversations. If you open a child directly, its group opens. If you close that group, the parent shows the name of the child you are reading.

The active child has a shaded background. A running session shows its elapsed time or a short activity label. On desktop and web, a bold count on a closed group means that a child has an unread reply.

Large groups show eight children first. The list also shows the active child, children that need attention, and their parents. Select **Show more** to see the next rows. Search finds child titles and opens matching groups until you clear the search. On mobile, press and hold a child for **Archive**.

On desktop and web, focus the parent and press **Right** to expand it. Press **Right** again to move to the first child. Use **Up** and **Down** to move through visible rows. Press **Left** to return to the parent or close an open group. Press **Enter** or **Space** to open the selected conversation.

On desktop and web, **Shared with you**, **Working**, **Snoozed**, and **Completed** can each open to about one third of the session sidebar. Scroll inside a section to see more rows. Pinned and active sessions use the main list.

To change the order of pinned or active sessions on desktop and web, drag a row to a new place in its section. A line shows where it will go. You can also focus a row and press `Option+Up` or `Option+Down` (`Alt+Up` or `Alt+Down`). A drag still adds the session as a reference when you drop it on a prompt or beside the conversation. Active sessions keep your order while others work. A session that returns from **Working** goes to the top of the active list until you move it again. After a reload, it goes back to its saved place, or to its creation order if you never moved it. A new pin goes to the top of the pinned list. The order is saved for you on the session's host, so mobile shows the same order. To move a session, its host must be connected. In the project view, folders keep their own order, and only pinned sessions move.

In the desktop and web sidebar's project view, each expanded folder shows up to six sessions, plus the session you are reading if it is farther down. Select **Show more** to see the other sessions, or **Show less** to return to the preview. A dot on the folder marks hidden sessions that need your attention. Sidebar search shows all matching sessions. The mobile Threads list uses a project filter.

To show the sessions of some hosts only on desktop and web, open the project filter in the sidebar. When you have two or more hosts, the bottom of the menu has a host row. Select it to show a checkbox for each host. Your choice applies to the projects in the menu, to every sidebar section, to drafts, and to search. The menu stays open while you change hosts. **All hosts** shows all hosts again. When the filter is on, the filter button shows the icons of up to two shown hosts, and `+` for more. This client keeps your choice after a reload and while a host is disconnected. A new host is shown. If you hide every host of the selected project, the filter changes to all projects. If you hide all hosts, Solus keeps the project. The mobile app does not have this filter.

## Switch between recent sessions

In the main desktop window, tap `Ctrl+Tab` to return to the last session you visited. Tap it again to switch back. To see the list, press `Ctrl+Tab` and hold `Ctrl`. Press `Tab` to move forward or `Shift+Tab` to move back. Release `Ctrl` to open the selected session and focus its input. Press `Esc` to cancel and keep your focus.

The list shows active sessions you visited in this window, most recent first. Replies and changes to the sidebar order do not move them. Sessions in separate windows stay out of the list. The list resets when you reload the window, change accounts, or switch organizations.

Use `Alt+Shift+Right` and `Alt+Shift+Left` (`Option` on Mac) to move between branches or tabs. To change the switcher keys on desktop or web, search for **recent session** in **Settings → Keybindings**. A shortcut without `Ctrl` switches immediately. On web, the browser keeps `Ctrl+Tab` and `Ctrl+Shift+Tab` by default. These keyboard commands do not apply to the native mobile app.

## Cite part of a reply

On desktop and web, select text in an assistant reply and press `Option+C` on macOS or `Alt+C` on Windows and Linux. You can also right-click the selection and choose **Cite**. On web, `Shift+F10` or the context menu key opens the menu. On mobile, touch and hold the reply, select the text, and tap **Cite**.

**Cite** adds the selection to the conversation’s draft and focuses the input. To change the shortcut, search for **Cite** in **Settings → Keybindings**. On desktop and web, **Ask in New Session** opens a fork with the selection as an unsent draft. Your draft in the source conversation stays in place.

## Switch providers during background work

After the current reply ends, select a different provider and send a prompt.
The new provider starts while the previous provider's background tasks continue.
Use **Stop** in the background work row to stop those tasks. On desktop and web,
this row is available after the new reply ends. A prompt sent during an active
reply waits in the queue. Stop the current provider's background tasks before
you reset its session.

## Child agent transcripts

**Agents** shows one row for each child session. A follow-up prompt updates that row. Two agents with the same title have separate rows if they have different session IDs.

Open a subagent card to see its commands and replies while it runs. The pane shows them in the same layout as the main conversation. It also has the same find bar, jump to end, message rail, and automatic load of earlier activity. Their shortcuts act on the pane while the pane has focus. If the subagent starts agents of its own, their cards open in the same way. This includes Claude skills that use `context: fork`. The final report stays with the card when you reopen the session.

Child sessions finish without a notification sound.

## Answer a question

When you submit an answer, Solus closes the question card and shows the next question, if there is one. You can keep typing while the host processes your answer. If delivery fails and the question is still open, the card returns with your selections and text. The transcript shows the answer after the host confirms it.

## Let an agent answer a question

Tell your agent which question to answer in another session on the same host.
Give it the answer or tell it to make that decision for you. The agent uses
`pending_request` to find and answer the question. The target session records
which agent sent the answer.

This includes Antigravity's own `ask_question` forms. An agent can leave
optional fields blank. Forms from named MCP servers still use their cards.

Use the question card to answer directly. Approvals, plan decisions, and
requests for secrets still need you.

## Review changes after Stop

When Solus saves a snapshot after Stop, open the diff and select **Latest
turn**. If a later turn has run, select the stopped turn from **Turn**. On
mobile, select the turn in the Review sheet. A saved Git diff shows the edits
between that turn's start and end. Later edits stay outside that diff. A saved
snapshot with no file changes has an empty diff. A turn without a snapshot
has no diff.

## Link an issue or pull request to a session

On desktop and web, open the session menu. Choose **Issues** → **Link issue…** or **Pull Requests** → **Link pull request…**. You can also open these menus from the corresponding sidebar badges. Search and select a result. Press `Escape` to cancel.

On mobile, tap **+** in **Linked pull requests**. The picker shows open pull requests for the session repository. On all clients, you can search by title, enter a number such as `#123` for a known repository, or paste a GitHub pull request URL from any repository. The picker omits pull requests you already linked.

When you collapse **Working**, the heading shows the session count. Other collapsed groups show the most urgent hidden session status. Questions, approvals, plan reviews, and tasks that need you come first. Rate limits, failures, reminders, and unread results take priority over running work. Expand the group to see each session. A group with no status keeps its count.

The pull request icon in a project folder or section heading counts distinct sessions with at least one pull request. It follows the links used by the session rows, including closed and merged pull requests. Two sessions linked to the same pull request count twice. One session with several links or tabs counts once. The count includes hidden rows in the current group after filters, but excludes drafts and nested sessions. It disappears at zero. Mobile shows the count on the Working, Snoozed, and Settled shelves.

## Move a session to another project

Open the session menu or the command palette and choose **Move to project…**. On mobile, choose a folder in the move sheet and tap **Move session**.

On desktop and web, you can also drag one session onto another folder heading in the sidebar project view. A ring marks a folder with a checkout on the session’s host. Drop the session to open **Move to project** with that checkout selected. Check the path, choose another destination if necessary, then confirm or cancel. The drop alone changes nothing.

Search by project name or folder path on the session's host. Select a result
and choose **Move session**, browse with **Choose folder**, or choose **Continue without project**
to give the session an empty chat folder. If the current folder disappeared,
use the warning in the conversation to choose a replacement, continue without
a project, or check the folder after you restore it.

The session keeps its address, conversation, links, and schedules. Files stay
in their current folders. Worktree files also stay in place. When the session
moves, it leaves its previous project and folder grants. The next turn starts
a fresh thread with the same agent and carries prior conversation context.
A divider in the conversation shows where the session moved, with the name of
the new project. An agent that moves a chat into a project shows the same
divider.
After that turn, you can switch agents as usual.

Wait for running and queued work to finish before you move the session. If a
guest link gives access to the current workspace, remove that access before
moving. The session and its existing transcript remain available by the link.
