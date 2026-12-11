# Session list: send only the completed sessions that the sidebar shows

Status: built (2026-12-11). Desktop and web read the window from the Solus host. The Solus API of an organization (`solus-api:` session sources) still gets the full list; the client does not know if that service has the field.

## 1. Problem

Desktop and web read every listed session of a host when they start and each time they connect again. The sidebar then hides most of them. The phone reads every listed session in its first snapshot, and writes the full list to its storage after each change.

Counts from one real host (2026-12-11, top-level sessions of the last 30 days):

| Sessions | Count |
| --- | --- |
| In the list that the host sends | 1,093 |
| Open | 28 |
| Completed | 1,065 |
| Completed in the last 2 days (the sidebar's default window) | 51 |

The host already has a time limit: a session leaves the list after 30 days with no activity (`SESSION_LIST_IDLE_MS`), unless it is snoozed or has an open pull request. The sidebar has a second, shorter limit: `sidebarCompletedRetentionDays` (default 2, range 1 to 365). The sidebar applies it as its last step (`completedRowsWithinRetention` in `SessionSidebar.svelte`), after the download, the store writes, and the row build.

### 1.1 Measured cost

The measurement used the real router, query, SDK, and client code on a temporary database with the counts above and 4,302 sessions in total. Times are the median of 15 reads with Bun on one Mac. The second row reads the rows by id, so it does not include the new filter. A read of the few columns that the filter needs took 0.7 ms more.

| Read | Rows | Requests | JSON | Gzip | Host time | Client decode |
| --- | --- | --- | --- | --- | --- | --- |
| Full list, new start | 1,092 | 7 | 1,721 kB | 280 kB | 35 ms | 8 ms |
| Open + completed in 2 days | 79 | 1 | 126 kB | 21 kB | 2.5 ms | 0.4 ms |

The requests go one after the other, because each page needs the cursor of the page before. On a host that is 80 ms away, 7 requests wait about 560 ms on the network (calculated, not measured).

The phone gets all rows in one session shell snapshot. The measurement used the same records, without folders and projects, and did not run on a phone:

| Session shell snapshot | Rows | JSON | Gzip |
| --- | --- | --- | --- |
| Full list | 1,092 | 1,621 kB | 255 kB |
| Open + completed in 2 days | 79 | 120 kB | 19 kB |

The phone gets a new snapshot on its first connection, after a host restart (new epoch), and when its cursor is older than the host's log (24 hours or 10,000 keys). Other reconnects get only the changes. But each durable change saves the complete snapshot again (`scheduleSave` in `session-shell.ts`), and each app start parses it.

### 1.2 The revision is lost

A client can send the revision of its saved list and get "not changed" (304). The revision exists only when the complete list is in one answer (`completeRevision` in `workspace-records.ts`), and the device cache keeps it only for 200 records or fewer (`MAX_CACHED_RECORDS_PER_HOST`). A person with more than 200 listed sessions never has a revision, so each connection downloads the full list.

### 1.3 What this does not fix

- The slow complete and archive actions. Their cause was the project lookup, and that fix is separate.
- The time to open a conversation, to send a message, or to stream an answer. Those do not read the list.
- The first paint. The list already paints from the device cache, or from a first page of 32 rows.
- A local host. There the full read costs about 45 ms.

The gain is for remote hosts, for reconnects, for phones, and for the memory and work of each client.

## 2. How T3 Code does it

T3 Code (commit `33ee8713`) sends the active threads, the 25 newest settled threads, and a count of the older ones for each project. It pages the older ones when the person opens the shelf. Its client keeps the list in IndexedDB and continues from a sequence number.

Solus does not need the count or the pages: its sidebar has no control that shows completed sessions older than the window. An older session is found through search.

## 3. Decision

Add one filter to the list request and to the session shell: `settledAfter`. Desktop, web, and mobile send the start of the person's window, from the one setting `sidebarCompletedRetentionDays`. To see older completed sessions in the list, the person makes the setting longer. There is no separate "Show older" control.

The host leaves out the sessions that were completed before that time.

Not chosen:

- **Move desktop and web to the session shell** (`docs/plans/mobile-session-shell.md`). The shell sends only changes after a cursor, but its first snapshot has every row too. The filter removes about 93% of the bytes with a much smaller change. The move stays possible later.
- **A fixed number of completed sessions**, as T3 Code has. The setting is in days, so a fixed number would hide rows that the person asked for, or send rows that the sidebar hides.
- **A shorter `SESSION_LIST_IDLE_MS`.** It also removes open sessions, and it applies to every client.

## 4. Contract

- `workspaceSessionQuerySchema` (`packages/contracts/src/solus-api/queries.ts`) gets `settledAfter` (a date and time, optional). It applies to `scope=list` only. Run `bun run sdk:generate` after the change.
- `SessionRecordListFilter` gets `settledAfter` and `sessionIds`, and `sessionRecordList` passes them on. The query already has `sessionIds`; only the client filter does not.
- `SessionShellOpenRequest` gets `settledAfter` (optional).
- `HostCapabilities` gets `sessionListSettledAfter`. The query schema is strict, so an old host refuses an unknown field with 400. Without the capability, the client asks for the full list, as now.

## 5. Host

`readSessionListPage` gets one more condition when `settledAfter` is present. A session stays when one of these is true:

- it is not completed for this reader (`COALESCE(reader_view.settled_at, session_records.settled_at) IS NULL`, the rule of `settleFor`);
- it was completed after `settledAfter`;
- it is snoozed or pinned by this reader;
- it is shared with this reader. The Workspace page shows those also when they are completed, and the sidebar does not.

The condition is in the query, so the host does not build the rows that it leaves out. The order, the cursor, the access rules, and the entity tag stay the same. The same code answers for an organization in API mode.

## 6. Desktop and web

### 6.1 The read

`SessionListStore.readHost` sends `settledAfter` = now − `sidebarCompletedRetentionDays`. A list of 200 rows or fewer is then one answer, so the revision works and the device cache keeps every row.

The host compares the revision with the content of its answer. A later `settledAfter` with the same rows still gives "not changed".

When the person makes the window longer, the store reads each host again with no revision. A shorter window needs no read.

### 6.2 Sessions that the list does not have now

`applyHostRecords` removes each row that the answer does not have, with its state and view. These readers need a change or a check:

| Reader | Effect | Action |
| --- | --- | --- |
| A tab that is open on an older completed session | `stateFor` gives nothing, so the row goes to the active list | Read the sessions of open tabs that the answer does not have, in one request with `sessionIds` |
| Project menu in `SessionBreadcrumb` (`projectSummaries`) | A project with only older completed sessions leaves the menu | None after the change of §10: the menu shows the projects of the project picker, not the projects of the rows |
| Project filter of the sidebar | None: it already adds the known projects | Check |
| Shared sessions on the Workspace page | None: the host keeps them | Check |
| Pins | None: the host keeps them | Check |
| Picker, command palette, references | None: they ask the host for search and for recent sessions | Check |
| Complete with child sessions (`completeSessionTree`) | None: it reads the children from the host | Check |
| Archive, complete, or open again for a session that is out of the list | `homeFor` uses its fallback | Check with a session on a second host |

The first row is the largest risk. It already occurs for a completed session with no activity for 30 days, but it would become common.

### 6.3 Rows that pass the window

A row that becomes too old while the client runs stays in the store until the next read. The sidebar keeps its own filter, so the row does not show.

## 7. Mobile

Decision (2026-12-11): mobile uses the same window as desktop and web.

- **Setting:** the phone already syncs the personal settings. Its Settings screen gets the same control (1 to 365 days).
- **Snapshot:** `sessionShellOpen` sends `settledAfter`. The host gives the condition of §5 to its list read.
- **Changes after a cursor:** no change on the host. A change to an older completed session can still arrive as `row.updated`.
- **The phone keeps the window itself:** it removes completed rows that are older than the window when it takes an answer, applies a change, or saves. The same exceptions apply (snoozed, pinned, shared). So the saved list stays small, and a row that passes the window goes away with no host event.
- **A longer window:** the phone opens the shell again with no cursor, because it does not hold the older rows.
- **Search:** this must change. The home list shows a host search result only when its row is already in the list (`byKey` in `session-list-layout.ts`), and `SessionSearchMatch` drops the record. The result must keep the record and make a row from it. Without this, search on the phone cannot find a session that was completed before the window.
- **An open conversation** on an older completed session must keep its completed state, as on desktop (§6.2).
- **An old host** ignores the window. The phone still applies its own window, so the saved list is small there too.

## 8. Phases

1. Contract, host condition (list and session shell), and capability.
2. Open tabs on desktop and web (§6.2), and search results on the phone (§7). These are correct with the full list too, so they can go first.
3. Desktop and web send `settledAfter` and read again when the window becomes longer.
4. Mobile: the setting, the window, and the request.
5. Update `docs/user/fast-session-loading.md` and `docs/plans/mobile-session-shell.md`.

## 9. Tests

- **Host:** an older completed session is absent; a session completed in the window, an open one, a snoozed one, a pinned one, and a shared one are present. A completion by the reader and a completion by the session both count. A request without `settledAfter` gives the same rows as now.
- **Client:** a host without the capability gets no new field. The second read of an unchanged list gets 304. An open tab on an older completed session stays completed. A longer window reads again.
- **Phone:** an older completed row is not in the saved list; a late `row.updated` for it does not show it; a longer window opens the shell with no cursor; search shows a session that is out of the list.
- **Measure:** run the measurement of §1.1 again, and add one remote host.

## 10. Decisions and open question

- Mobile uses the same window (2026-12-11).
- The setting controls how far back the list goes. There is no "Show older" control (2026-12-11).
- The project menu in the breadcrumb (a click on the project name at the top of a conversation) shows the same projects as the project picker of the composer (`ProjectChip`): Your projects, with search, New project, and Open project. It no longer lists the projects of the sidebar rows, so the window does not change it (2026-12-11).
- Open: what a click on a project does in a conversation that has started. The project picker opens a new session in that project when its source has started (`openChosenProject` in `project-picker.svelte.ts`). The menu now opens the most urgent session of that project, and shows "needs you" and the count of sessions. In a new session that is not sent, the click moves it to that project, as the picker does.
