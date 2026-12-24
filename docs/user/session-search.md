# Session search

On desktop and web, open the command palette with `Cmd+K` or `Ctrl+K` to return to a recent session or search by title or message. Select a message match to open that part of the conversation. Start the query with `>` to search actions and Settings. Use **Search** for the full results and filters.

**Recent searches** keeps the last 10 distinct session search queries in this
client's local storage. Submit a query or open a session from its results to
save it. Open the history menu to recall a query in the search field or use
**Clear search history** to remove all saved queries. On desktop and web,
press `Alt+H` in the search field to open the menu. On mobile, look in
the session list toolbar or the **Projects and hosts** menu. Recently active
sessions have their own list.

Enter a whole issue key such as `ENG-12`, a GitHub reference such as `owner/repo#12`, or an issue or pull request URL to find linked sessions first. A bare number or `#12` searches GitHub issues and pull requests across repositories. Use `pr 12` for pull requests only. These searches also work in the agent session search tool.

A project search uses the checkout on each connected host. Workspace records use the repository key. A host without a matching checkout is skipped. Use **All projects** to include chats and other projects.

The first results can change order for up to 250 ms while other hosts reply. Moving through results with the keyboard, hovering over a result, or pressing a result in the native command palette holds the order. Late results can still appear below those already shown.

Message matches favor messages with the provider's user role when the match quality is similar. Search leaves out delegated child sessions. You can still open those sessions from a link or their parent. Independent sessions, forks, automation runs, and webhook runs remain searchable and use the same ranking rules. A session that moves between hosts keeps its identity. Solus uses its existing session and host records to choose which copy to open.

Solus filters search results using the session records. The transcript indexes still serve direct message lookup. The Workspace record API uses the same search rules for mirrored records. The separate `solus-cloud` repository owns the deployment of that API and when a new version reaches the cloud.

Put straight or curly double quotes around the full query to find an exact phrase. For example, `"fix the sidebar"` finds those whole words next to each other, in that order, in one name or message. An unquoted query or a query with an unfinished quote uses the usual word search.

You can still paste a branch name or a pull request reference such as `#482`, `pr 482`, or a pull request link in quotes.

**Find in conversation** on desktop and web searches the open conversation.
A distant match opens a small window of messages around it. The latest
messages stay in the conversation and continue to update. Select **Load
skipped activity** to load another page between the match and the latest
messages. Select **Load earlier activity** to go farther back from the match.
The same jump works when you select a message from session search. On the
native app, select a message match from the session list or command palette,
or open a message citation.

Find in conversation also searches the visible text of HTML visuals in replies,
including labels that a script adds. A visual that matches is one result: Find
scrolls to it and outlines it. Solus saves the visible text when the agent
previews the visual in the headless browser. When a reply publishes a visual
that the agent did not preview, the host measures it once in the headless
browser. A reply that arrives while the conversation is open becomes
searchable when it is complete, also in a Find bar that is open. For an older
visual with no saved text, Find uses the text in its HTML that shows without
scripts. Find does not open a visual or run its scripts, and it never matches
its HTML source. The saved text is limited to 65,536 characters.
