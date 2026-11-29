# Current session actions

On desktop and web, press `Cmd+K` or `Ctrl+K` while a conversation has focus. The **Current session** group shows the actions available for that conversation. If two conversations are open, the actions apply to the pane with focus.

Use **Snooze session** to choose a preset or set a date and time. You can also search for a preset, such as **Snooze tomorrow**. Use **Wake session now** to end a snooze. **Complete session** marks the session as completed. Use **Reopen session** to make it active again. **Archive session** removes it from your list. Open an archived conversation from session search and use **Restore session** to return it to your list. Pin and archive actions apply to your own list.

On mobile, use the session list menu for pin, snooze, wake, settle, un-settle, and archive. An open completed session also shows **Reopen** in the pill above the composer. Use the Archive screen to restore an archived session.

On desktop and web, **Shared with you**, **Working**, **Snoozed**, and **Completed** can each open to about one third of the session sidebar. Scroll inside a section to see more rows. Pinned and active sessions use the main list.

In the desktop and web sidebar's project view, each expanded folder shows up to six sessions, plus the session you are reading if it is farther down. Select **Show more** to see the other sessions, or **Show less** to return to the preview. A dot on the folder marks hidden sessions that need your attention. Sidebar search shows all matching sessions. The mobile Threads list uses a project filter.

## Switch providers during background work

After the current reply ends, select a different provider and send a prompt.
The new provider starts while the previous provider's background tasks continue.
Use **Stop** in the background work row to stop those tasks. On desktop and web,
this row is available after the new reply ends. A prompt sent during an active
reply waits in the queue. Stop the current provider's background tasks before
you reset its session.

## Child agent transcripts

Open a subagent card to see its commands and replies while it runs. This includes Claude skills that use `context: fork`. The final report stays with the card when you reopen the session.

## Let an agent answer a question

Tell your agent which question to answer in another session on the same host.
Give it the answer or tell it to make that decision for you. The agent uses
`pending_request` to find and answer the question. The target session records
which agent sent the answer.

This includes Antigravity's own `ask_question` forms. An agent can leave
optional fields blank. Forms from named MCP servers still use their cards.

Use the question card to answer directly. Approvals, plan decisions, and
requests for secrets still need you.
