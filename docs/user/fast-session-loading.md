# How Solus loads sessions fast

Opening a conversation in Solus uses optimizations across your device, the network, the Solus host, and Solus Cloud. Local, remote, and cloud sessions open quickly even after hundreds of turns, across desktop, web, and mobile.

## 1. Open only recent turns first

- **Small opening window.** Desktop and web request up to 5 recent turns when the cache is empty or its index is still loading. This also applies to restored tabs. A saved or prefetched page can supply up to 10 turns. Mobile normally starts with 5 turns on a cold open and 10 on a warm open. Large iOS sessions can start with 2 turns.
- **Latest reply first.** For a large, finished conversation, the 5-turn page can hold only the latest reply and nearby messages. If a turn is very long, scroll up to load its earlier tool activity and the original prompt. The 10-turn page has no such limit: it holds whole turns up to the bounds on older pages below, so a warm open usually fills the screen with no extra request.
- **Full page after a cold open.** On desktop and web, 1.5 seconds after a session opens with the 5-turn page, Solus gets the 10-turn page in the background and saves it. The next open of that session starts from the larger page. Solus does not do this for a session file of 16 MiB or more. Such a session is not kept in memory at startup, so its first open gets the small page from the host and shows the latest reply sooner.
- **Follow-up messages.** When you send a follow-up, Solus scrolls to the end of the conversation without adding blank space below your message. This also applies when the original prompt has not loaded yet.
- **Scroll-ahead paging:** As you scroll up, Solus loads earlier history in 20-turn pages starting 3 screens before you reach the top, so scrolling does not pause to wait. On mobile, older pages wait for an active drag or momentum scroll to finish before inserting so the list does not jump under your finger.
- **Bounds on older pages.** Solus normally loads whole turns up to 500 rows or 1 MiB. It can split a turn at 2,000 rows, 4 MiB of output, or 16 MiB of raw transcript reads.
- **Read from the end of the file.** For Claude Code and Antigravity sessions, the host reads backwards from the end of the JSONL transcript in chunks that grow from 64 KiB to 2 MiB. For completed Codex sessions with turn IDs, the host can request the latest 32 items first. If it needs more history, it can read up to 4 turns at a time.

## 2. Keep payloads small

Solus sends only what the visible conversation needs right away.

- **Deferred tool bodies and artifacts:** Large tool outputs stay on the host; the initial page sends only status, byte size, and short error previews. Expand a tool card to load its full input. Large saved HTML previews and their updates load as you approach them. Each preview uses the version shown in that reply. You can read the conversation while the previews load.
- **Host-stored prompt images:** Inline prompt images are stored as assets on the host and fetched by URL instead of being re-sent inline on every open.
- Solus reserves space for screenshots before they load. The host checks up to 64 local images per page, starting with the most recent replies. If the size is unknown, Solus fits the full image inside a 16∶9 preview. Open the preview to see the full-size image.
- On desktop and web, Solus loads gallery thumbnails as they come into view. You can open the full gallery from any thumbnail.
- Solus uses saved heights for HTML replies and artifacts. The first time you open an artifact, its height can change as the content loads.
- **Compressed transport:** Remote WebSocket connections compress frames (`perMessageDeflate`), reducing transcript transfer size over slower links.

## 3. Device cache and delta sync

Sessions you have seen or warmed display immediately from your device while Solus checks the host for updates.

- **Desktop and web two-tier cache:** Desktop and web keep up to 64 recent first pages (up to 16 MiB) in memory for instant frame-0 display, backed by a persistent IndexedDB store (up to 256 pages, 32 MiB, and 30 days per host). Individual pages over 4 MiB are not cached so one oversized session cannot evict others.
- **Mobile two-tier cache:** The native mobile app keeps up to 32 recent first pages (up to 12 MiB) in memory for instant frame-0 display and same-tick delta confirmation, backed by a bounded on-device SQLite store for session list snapshots and saved/prefetched pages (painting them before the host responds).
- **Block-level delta sync:** When refreshing a cached session, desktop, web, and mobile send hashes of the message blocks they already have. The host—and Solus Cloud—returns only new or changed blocks, cutting repeat transfer sizes by more than 95%. When the host confirms nothing changed, the UI skips rebuilding the message list and does not write the page to storage again.
- **Bounded disk waits:** When opening a session that is not in memory yet, desktop and web wait at most 12 ms for a local disk lookup before sending the host request, so slow storage never delays the network read.
- **Account and host isolation:** Cached pages are separated by account and host. Switching accounts clears in-memory entries, and forgetting a host deletes its stored cache.

## 4. Background warming and anticipatory prefetching

Solus prepares likely next sessions before you click or tap them.

- **Host-side prewarming:** When a client loads the session list on an execution host (desktop, web, or mobile), the host pre-reads the first page of the 10 most recent sessions in the background (2 at a time) for both 5-turn and 10-turn opening windows. It also re-warms a session 1 second after an agent turn finishes. If you open a session while the host is already prewarming it, your request joins the in-flight read instead of parsing the file twice.
- **Client background warming (desktop and web):** After startup finishes painting, desktop and web warm the first page of up to 15 recent resting sessions per connected local or remote host (3 at a time). It skips running, already-open, already-fresh, and 16+ MiB sessions, and pauses when the window is hidden.
- **Hover and press prefetch (desktop and web):** Resting your pointer or keyboard selection on a sidebar row for 100 ms—or pressing down before releasing—starts loading that session's first page, description, and dependencies. Up to 8 prefetched pages and 16 descriptions per host remain buffered as you move across rows. If a matching page arrives while an idle session opens, Solus can show it while the host confirms the latest state. Cloud copies of sessions on offline machines are prefetched the same way.
- **Startup preloading (desktop and web):** On launch, Solus preloads the conversation view code chunk and prefetches the active tab's transcript before the interface finishes mounting, falling back to device cache if a remote host is still connecting.
- **Mobile shell snapshot and prefetch:** Mobile opens the session list with a cursor-based snapshot so reconnects receive only changes since the last sequence, and prefetches recent conversations in the background.

## 4a. A small session list

The session list has your open sessions, and only the completed sessions that the sidebar shows.

- **Your window:** Settings → Sessions → Completed sessions (1 to 365 days, default 2) sets how far back the Completed section goes, on desktop, web, and mobile. The host leaves out the sessions that you completed before that time, so it does not send rows that you do not see. Snoozed, pinned, and shared sessions always stay.
- **Older sessions:** search finds them. A tab that is open on an older completed session keeps its state. A longer window reads the list again.
- **One request:** with a list of 200 sessions or fewer, the list is one answer, so a reconnect with no change gets "not changed" from the host. On one host with 1,093 listed sessions, a cold read went from 7 requests and 1.7 MB to 2 requests and 161 kB.
- **Older hosts:** a host without this feature sends the full list, and the sidebar hides the older rows as before.

## 5. Fast host reads and provider caching

When a host must answer a page request, it minimizes disk, IPC, and CPU work across every provider.

- **In-memory provider page cache:** Hosts keep up to 64 parsed provider pages (up to 16 MiB) in memory for Claude Code, Codex, Antigravity, and Replay, keyed by exact transcript path and file revision (device, inode, size, and both change timestamps). Any edit to the transcript invalidates the cached entry immediately, and private user directories never cross. A session that has only background work, and no running turn, uses this cache too.
- **No JSON re-parse on warm hits:** Warm host cache hits return shallow-cloned rows with a precomputed content digest instead of serializing and re-parsing JSON on each open, while still running per-caller access checks, activity merges, and live state updates.
- **Projected block cache:** The host and Solus Cloud also cache projected wire blocks per verified source digest, so full hits, partial deltas, and cold opens of already-warmed pages skip message projection and SHA-256 block re-hashing.
- **Provider-specific fast paths:**
  - **Claude Code:** Resolved transcript paths are cached to avoid repeated filesystem lookups; cold reads pre-filter lines before JSON parsing, validate with a single specialized schema, size byte budgets lazily until near the page cap, and skip directory scans when no forked skills exist.
  - **Codex:** Warm hits on idle threads validate the rollout file revision on disk with a single `stat` and return directly from memory with zero app-server IPC (skipping `thread/read`, `thread/resume`, `thread/turns/list`, and `thread/items/list`), skipping subagent reconciliation unless Codex subagent cards are present and skipping SQLite async-question queries when a session has none. Cold reads fetch up to 4 turns concurrently with lazy byte-budget sizing, so a read of one thread does not delay the next thread that you open.
  - **Antigravity:** Transcripts are stored as append-only JSONL and read asynchronously from the tail in growing chunks (64 KiB to 2 MiB) with detached tool updates resolved across page boundaries and revision-verified in-memory page caching.
  - **Solus Cloud copies:** Mirrored transcript pages are parsed in a single pass and reuse cached block manifests for full and partial delta responses.

## 6. Fewer network round trips

Opening a session overlaps independent work and avoids extra round trips.

- **Single combined open request:** Opening a session—both from the sidebar and when activating a cold restored tab—sends one combined `openSession` request that returns the history page, session description, and live watch subscription together in one round trip instead of three separate requests. On the host, reading the history page, describing the session, and joining the live watch all start in parallel.
- **Instant re-activation and parallel secondary reads:** Clicking a tab that is already open activates it immediately without waiting on the host. When a restored tab already prefetched its history page at startup, description and watch requests run in parallel in one round trip. For new tabs, turn-snapshot refreshes run in parallel with history loading, while git status, environment checks, task bindings, and plugin commands load without blocking the conversation.
- **Clean running-turn handoff:** If a session is currently running, the host replays the live turn from its in-memory turn log and leaves that in-progress turn out of the durable history page, so settled history and live output appear together with no duplicate bubbles or extra fetches. The host reads the settled history one time for each running turn. Each later open of that session during the turn gets the page from memory.

## 7. Instant switching and smooth rendering

When you open a conversation at the latest reply, Solus checks whether the messages fill the visible area. If there is room and more history is available, it requests earlier turns before showing the conversation. A full screen or a complete conversation needs no extra request. Opening a search result keeps the selected message in view.

Desktop and web request up to five earlier turns at a time to fill the screen. They wait up to 160 ms for this step. If the host takes longer, you can read the latest reply while earlier turns fade in above it. Scrolling up still loads up to 20 turns at a time.

On desktop and web, Solus checks visible artifact sizes and change summaries in parallel. If a change summary is still loading, Solus gives it up to 20 ms to arrive before showing the reply. It skips the hidden rows of collapsed activity until you expand the turn. When you scroll up, Solus updates your saved reading position as it measures the rows.

On mobile, Solus uses the first layout to start HTML previews and request earlier turns in pairs. It counts the turns that arrived, even if the host returned fewer than requested. The list can show the latest reply after 180 ms if earlier turns are still loading.

On all three clients, the conversation fades in after loading. With reduced motion on, the text appears immediately.

Once messages arrive, the interface keeps switching and rendering lightweight.

- **Mounted recent-tab pool (desktop and web):** Solus keeps the active conversation plus your 3 most recently visited tabs mounted in the background so switching between recent sessions is instantaneous. Older tabs unmount and release older pages while preserving scroll position and expanded items.
- **Cold restored tabs:** On app startup, restored tabs paint immediately in the tab bar from local storage. Inactive tabs stay cold—fetching only lightweight metadata in a batch—until you select them or they become active.
- **Virtualized, incremental transcript:** Only rows near the viewport mount. Turns build incrementally per segment as tokens stream rather than scanning the entire transcript. Settled markdown and tool-result pairings are memoized (`O(1)` lookup per tool call), and initial scroll positioning settles in a single animation frame when layout is already stable.

## At a glance

| Optimization | Local host | Remote host | Solus Cloud copy | Desktop & Web | Mobile |
| --- | --- | --- | --- | --- | --- |
| Paged first load (5 or 10 turns) and scroll-ahead paging | Yes | Yes | Yes | Yes | Yes |
| Deferred tool outputs, inputs, and artifact HTML | Yes | Yes | Yes | Yes | Yes |
| Host-side prewarming and in-memory provider cache (Claude, Codex, Antigravity) | Yes | Yes | — | Yes | Yes |
| Fast cold reads (tail reads, 4-way Codex turns, single-pass cloud reads) | Yes | Yes | Yes | Yes | Yes |
| Projected block cache on host and cloud (`HistoryPageManifests`) | Yes | Yes | Yes | Yes | Yes |
| Two-tier device cache (instant paint before host responds) | Yes | Yes | Yes (desktop & web) | Memory + IndexedDB | Memory + SQLite |
| Block-level delta sync (`knownHistoryBlocks`) | Yes | Yes | Yes | Yes | Yes |
| Client background warming of recent sessions | Yes | Yes | — | Top 15 per host | Recent list prefetch |
| Hover, press, and startup prefetch | Yes | Yes | Yes | Yes | Shell snapshot + press prefetch |
| Single combined `openSession` round trip (parallel page, describe, watch) | Yes | Yes | — | Yes | Yes |
| Mounted recent-tab pool and cold restored tabs | Yes | Yes | Yes | Yes | — |
