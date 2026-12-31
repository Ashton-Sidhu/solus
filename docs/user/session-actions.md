# Current session actions

On desktop and web, press `Cmd+K` or `Ctrl+K` while a conversation has focus. The **Current session** group shows the actions available for that conversation. If two conversations are open, the actions apply to the pane with focus.

Use **Snooze session** to choose a preset or set a date and time. You can also search for a preset, such as **Snooze tomorrow**. Use **Wake session now** to end a snooze. **Complete session** marks the session as completed. Use **Reopen session** to make it active again. **Archive session** removes it from your list. Open an archived conversation from session search and use **Restore session** to return it to your list. Pin and archive actions apply to your own list.

When you snooze, complete, or archive a session, Solus stops background commands your agent left running, such as a development server. Automatic completion also stops these commands. If the agent is still working, cleanup waits until it finishes. If the session wakes before then, the snooze no longer triggers cleanup. Waking, reopening, or restoring a session won’t restart a stopped server.

Solus completes a session automatically when all its linked pull requests are merged or closed, or when its task is done. If work or a question for you is left, the agent can keep the session open. You can also ask the agent to do this. The session then stays in your active list until its next message, or until you complete it. **Reopen session** has the same effect.

When a snooze expires, the blue alarm shows **Woke**. Open its menu and choose **Dismiss reminder** to clear the reminder without opening the session. Choose a snooze time to set a new reminder. On mobile, tap **Woke** or choose **Dismiss reminder** in the session menu.

On mobile, use the session list menu for pin, snooze, wake, settle, un-settle, and archive. An open completed session also shows **Reopen** in the pill above the composer. Use the Archive screen to restore an archived session.

To find an archived session, open **Settings → Sessions → Show archive** on desktop or web, or **Settings → Archive** on mobile. Search by session title, project name, folder path, or host name. On desktop and web, press `Escape` in the search field to clear it. Select **Restore** to return a session to your list.

When you complete the session you are reading, Solus opens the next active session in the list. At the end of the list, Solus goes back to the first active session. If you complete a different session, the current conversation stays open.

Open a session to mark the latest reply as read on all your devices. **Mark unread** keeps it unread until you select it again. Opening the parent session also clears its children’s completion checks.

A failure stays visible until you select **Dismiss error** or start another turn. If you are reading earlier messages, select the down arrow to reach the error. An approval request or rate limit stays visible until it ends.

Completing a session also completes the sessions it started, including their children. This applies across hosts and with closed tabs. If a child host is unavailable, reconnect it and try again. The parent stays active until the child updates succeed.

You can complete, reopen, archive, or restore a session when its host is offline. The row moves at once. The change stays on this device until then, also after a restart. Other devices show the change after the host gets it. When the host reconnects, Solus completes the sessions that the session started. If one of them is on another host that is offline, Solus tries again at the next connection. An undo before the host reconnects cancels the change. If the host refuses the change, the session returns to its previous place. On desktop and web, a message also tells you.

Select a session title to open its conversation. To open a child session, select its row in the parent conversation’s **Agents** card.

On desktop and web, only child sessions you open appear under the parent in the sidebar. Select the child count to collapse or expand the group. Closing a child removes it from the sidebar. You can reopen it from the **Agents** card.

With the sidebar focused, press **Right** to expand a group or move to its first child. Press **Left** to return to the parent or collapse the group. Use **Up** and **Down** to move through visible rows. Press **Enter** or **Space** to open the selected conversation.

To show the sessions of some hosts only on desktop and web, open the project filter in the sidebar. When you have two or more hosts, the bottom of the menu has a **Hosts** row. Select it to search the hosts and choose the ones to show. Your choice applies to the projects in the menu, to every sidebar section, to drafts, and to search. The menu stays open while you change hosts. **All hosts** shows all hosts again. When the filter is on, the filter button shows the icons of up to two shown hosts, and `+` for more. This client keeps your choice after a reload and while a host is disconnected. A new host is shown. If you hide every host of the selected project, the filter changes to all projects. If you hide all hosts, Solus keeps the project. The mobile app does not have this filter.

## Switch between recent sessions

In the main desktop window, tap `Ctrl+Tab` to return to the last session you visited. Tap it again to switch back. To see the list, press `Ctrl+Tab` and hold `Ctrl`. Press `Tab` to move forward or `Shift+Tab` to move back. Release `Ctrl` to open the selected session and focus its input. Press `Esc` to cancel and keep your focus.

The list shows active sessions you visited in this window, most recent first. Replies and changes to the sidebar order do not move them. Sessions in separate windows stay out of the list. The list resets when you reload the window, change accounts, or switch organizations.

Use `Alt+Shift+Right` and `Alt+Shift+Left` (`Option` on Mac) to move between branches or tabs. To change the switcher keys on desktop or web, search for **recent session** in **Settings → Keybindings**. A shortcut without `Ctrl` switches immediately. On web, the browser keeps `Ctrl+Tab` and `Ctrl+Shift+Tab` by default. These keyboard commands do not apply to the native mobile app.

## Cite part of a reply

On desktop and web, select text in an assistant reply and press `Option+C` on macOS or `Alt+C` on Windows and Linux. You can also right-click the selection and choose **Cite**. `Shift+F10` or the context menu key also opens the menu. On mobile, touch and hold the reply, select the text, and tap **Cite**.

On desktop and web, this also works for text inside an HTML preview, both in the reply and when the preview is expanded or open beside the chat. An expanded preview closes so that you can write your reply.

**Cite** adds the selection to the conversation’s draft and focuses the input. To change the shortcut, search for **Cite** in **Settings → Keybindings**. On desktop and web, **Ask in New Session** opens a fork with the selection as an unsent draft. Your draft in the source conversation stays in place.

## Switch providers during background work

After the current reply ends, select a different provider and send a prompt.
The new provider starts while the previous provider's background tasks continue.
Use **Stop** in the background work row to stop those tasks. On desktop and web,
this row is available after the new reply ends. A prompt sent during an active
reply waits in the queue. Stop the current provider's background tasks before
you reset its session.

## Child agent transcripts

Ask your agent to delegate a task when you want the result back in the current conversation. You can ask it to check progress or cancel that task. To keep the work separate, ask it to start a new top-level conversation. That conversation runs on its own and does not send a report here.

**Agents** shows one row for each child session. A follow-up prompt updates that row. Two agents with the same title have separate rows if they have different session IDs.

Open a subagent card to see its commands and replies while it runs. The pane shows them in the same layout as the main conversation. It also has the same find bar, jump to end, message rail, and automatic load of earlier activity. Their shortcuts act on the pane while the pane has focus. If the subagent starts agents of its own, their cards open in the same way. This includes Claude skills that use `context: fork`. The final report stays with the card when you reopen the session.

Child sessions finish without a notification sound.

A session that starts child sessions answers once, when the last of them finishes. Until then, the agents card shows how many are working, done, or waiting for you, and each finished child shows its result in its row. The answer continues the response that started the children. If you sent another message in between, the answer comes after it.

A child’s question or approval shows above the composer of the parent session, and you answer it there. The parent does not repeat it. A child that fails or hits a rate limit tells you right away. To learn more before the answer, ask the parent: it reads the child’s work and answers. A question you ask a child through the parent comes back as soon as the child answers.

Child reports and pull request watches can leave many short updates in a long session. To fold them, turn on **Fold background updates** in **Settings → Chat**. When a newer reply replaces a short update, the older one folds into the work duration of the answer above it, such as **Worked for 5m 50s**. Expand the work duration to see every update in order. Answers to your own messages, questions you answered, the newest reply, long replies, replies with images, and an update you replied to stay in view. An update that failed or that you stopped stays apart while it is the newest one. It then joins the work above it, and its failure stays in view. A stop also stays in view on desktop and web. On mobile, the work duration shows it instead, such as **You stopped after 2m 10s**. The setting is off by default and applies only to the device you set it on.

## Answer a question

When you submit an answer, Solus closes the question card and shows the next question, if there is one. You can keep typing while the host processes your answer. If delivery fails and the question is still open, the card returns with your selections and text. The transcript shows the answer after the host confirms it.

When you close a question without an answer (**Dismiss**, or **Let the agent decide**), the text and files that you added to the card move to the message composer of the session after the host accepts the dismissal. Solus adds them after the draft that is already there. If the host refuses the dismissal, they stay on the card.

On desktop and web, the find bar of the conversation also finds text in answered questions: the question, the options that you chose with their descriptions, and your note. It does not find the options that you did not choose. When you go to a match, Solus opens the card. The find bar does not find answered questions in earlier history that is not loaded.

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

On an issue page, use **Link to session…** to choose one of your open sessions. Type words from the session title or its project name in any order. Put the full search in double quotes to find an exact phrase in the title or the project name. Quotes also work in the search for issues and pull requests.

On mobile, tap **+** in **Linked pull requests**. The picker shows open pull requests for the session repository. On all clients, you can search by title, enter a number such as `#123` for a known repository, or paste a GitHub pull request URL from any repository. The picker omits pull requests you already linked.

When you collapse **Working**, the heading shows the session count. Other collapsed groups show the most urgent hidden session status. Questions, approvals, plan reviews, and tasks that need you come first. Rate limits, failures, reminders, and unread results take priority over running work. Expand the group to see each session. A group with no status keeps its count.

On desktop and web, the pull request icon in a project folder heading counts distinct sessions with at least one pull request. It follows the links used by the session rows, including closed and merged pull requests. Two sessions linked to the same pull request count twice. One session with several links or tabs counts once. The count includes hidden rows in the current group after filters, but excludes drafts and child sessions. It disappears at zero.

## Move a session to another project

Ask the agent to move the session to another project on the same host. If the
project has several folders, name the one you want. The move takes effect
when the turn ends. If you ask the agent to keep working, it resumes there.

To move the session yourself, wait for running and queued work to finish.
Open the session menu or the command palette and choose **Move to project…**. In global Search, use the session result’s actions to open the same picker. Press Escape to return to the selected result and search query.
The list has the same order as the project picker in the composer: pinned
projects first, then the ones you used most recently. It shows each project
folder on the session's host. Type a project name or folder path to search, use
the arrow keys to select a result, and press `Enter` to move the session. You
can also click a result. On mobile, tap a project.

On desktop and web, you can also drag one session onto another folder heading in the sidebar project view. A ring marks a folder with a checkout on the session’s host. Drop the session to open **Move to project**. The dropped project appears first. Press `Enter` to confirm, select another project, or press `Esc` to cancel. The drop alone changes nothing.

To use a folder that is not in the list, choose **Choose folder…**. To give the
session an empty chat folder, choose **Continue without project**, or **No project**
on mobile. If the current folder disappeared,
use the warning in the conversation to choose a replacement, continue without
a project, or check the folder after you restore it. If a message you sent
failed because the folder was missing, the session sends that message again,
with its attachments, in the new folder. It sends it one time. A move from
**Move to project…** does not send it again, and **Stop** cancels it.

The session keeps its address, conversation, links, and schedules. Files stay
in their current folders. Worktree files also stay in place. When the session
moves, it leaves its previous project and folder grants. The next turn starts
a fresh thread with the same agent and carries prior conversation context.
A divider in the conversation shows where the session moved, with the name of
the new project. After that turn, you can switch agents as usual.

If a guest link gives access to the current workspace, remove that access before
moving. The session and its existing transcript remain available by the link.
