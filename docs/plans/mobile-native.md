# Mobile app: Solus-native

Status: decided 2026-12-10. Stages 1 to 5 are done on the branch `solus/mobile-native` (2026-12-10). Stage 6 (names) is open. Nothing ran on a device or a simulator: section 8 says what is proved, and section 12 is the device check.

## 1. Decision

The mobile app in `apps/mobile/` started as the T3 Code mobile app with an adapter that projects Solus data into T3 types. Solus has no users on mobile yet, so no compatibility is necessary. We remove the T3 runtime, the T3 contracts, and the adapter. The screens stay and become Solus code. They read the Solus stores and render Solus types directly.

The main goal is performance and smoothness: a streamed token, a keystroke, and a keyboard frame do the minimum work.

End state:

- No import from `@t3tools/contracts`, `@t3tools/client-runtime`, or `@t3tools/shared`. No `apps/mobile/packages/` and no `apps/mobile/apps/`.
- No `effect` and no `@effect/*`.
- No `src/solus/` adapter, no `src/state/` atoms, no `src/connection/`.
- `LICENSE` (MIT, T3 Tools Inc.) stays, because the screens come from T3 Code.
- The native modules keep their names (`modules/t3-*`, `@t3tools/mobile-*-native`). A rename needs a native build to prove it and is not part of this work.

## 2. Structure

```text
apps/mobile/
  solus-core/        data layer: stores, typed with @solus/contracts and @solus/client-core
    app/             SolusApp (composition), useListened
    features/<x>/    one store family for each domain
    lib/             Listeners, settle, error message, HostQuery, storage (lib/storage),
                     pure utilities (lib/shared, lib/client)
  src/
    runtime.ts       the app object `solus` and the app-level effects
    features/<x>/    screens and their components
    components/      shared UI primitives
    lib/             shared screen utilities
    native/          JavaScript side of native modules
```

A screen imports a store from `solus-core` through the alias `@solus-mobile/` and the app object `solus`.

## 3. Vocabulary

| Old (T3) | Solus | Note |
|---|---|---|
| environment, `EnvironmentId` | host, `hostId: string` | plain rename |
| thread, `ThreadId` | session, `sessionId: string` | plain rename |
| thread shell, `EnvironmentThreadShell` | session row, `SessionRow` | the row of the session list |
| `ScopedThreadRef` | `{ hostId, sessionId }` | |
| project, `ProjectId` | folder (a `FolderEntry` of a host) | the Solus project is a different concept; its id is `projectId` |
| message, turn item | transcript item, `TranscriptItem` | |
| run | turn | Solus has no run id on the client |
| model selection, runtime mode, interaction mode | `RunSettings`, `AgentId`, `ReasoningEffort`, `PermissionMode` | |
| server config, server provider | host facts, `HostConfig` | |
| connection phase | `HostConnectionState` | |
| auth scope | permission, `solus.connections.may(hostId, permission)` | section 6 has the map |

New code uses the Solus names. Old identifiers and file names are renamed in the last stage, one concept at a time, with the compiler.

## 4. State pattern

One pattern, with no library:

```ts
export class HostSettings {
  readonly changes = new Listeners()
  stateOf(hostId: string): HostSettingsState { ... }      // answer: cheap, stable reference
  async load(hostId: string): Promise<void> { ... }       // command: stale guard inside
  async update(hostId: string, patch: Patch): Promise<void> { ... }
}

const state = useListened(solus.hostSettings.changes, () => solus.hostSettings.stateOf(hostId))
```

Rules:

- One `Listeners` for each independent state domain. Not one global one.
- A `read` callback is cheap and returns the same reference while the value is the same (`keepEqual` from `@solus/client-core/keep-equal`, or a one-entry memo). A new object on each read makes `useSyncExternalStore` loop.
- A hot store has keyed listeners (`Map<key, Listeners>`): the transcript by item id, the session list by row key. One changed item renders one row.
- A host read uses `HostQuery` (`solus-core/lib/host-query.ts`): a cache keyed by account scope, host, and input, with `LoadState<T>` (`idle`, `loading`, `ready`, `failed`), refresh, stale time, and release. `useHostQuery` reads it.
- A write is an `async` command on the store. The store has the permission check, the stale check, and the serial order. A screen calls it with `try`/`catch` or `settle()` (`solus-core/lib/settle.ts`). There is no command hook.
- Data from storage, a deep link, the clipboard, or a native module is checked with `zod`. Data that the app made in the same process has a TypeScript type only.
- An error for the user is an `Error` from a factory, with a `kind` field and an `isX` guard (`solus-core/features/hosts/pair-host.ts`).
- A read in a render or a snapshot uses `solus.connections.existing(hostId)`, which returns `null` when the host has no connection. `connection(hostId)` is a command: it makes and starts a connection. Use it only in a command or an effect. A component gets a connection with `useHostConnection`.
- Each `HostQuery` instance is connected to host removal (`forgetHost`) and to an account change (`forgetScope`).
- Device preferences are in `DevicePreferences` (a synchronous key-value store with a listener for each key).

## 5. Conversation

The list rows are built from `TranscriptItem`s in `solus-core/features/conversation/feed/`:

- `FeedRow` holds item ids and structure, not content. A row object changes only when the structure changes.
- Desktop, web, and mobile use `@solus/client-core/conversation-turns` and `user-burst`. These modules set turn boundaries, group tools and cards, and select the replies and cards that stay visible when a turn closes. `ConversationFeed` keeps a segment for each prompt, relay, or divider. A text delta updates its item without rebuilding the list.
- Mobile reads linked items and change summaries from the session host. Linked items belong to the turn in which the user or agent linked them. A change summary covers the time from one prompt to the next. A cloud copy reads its saved diff on demand.
- The composer and background tasks use the same question fields. A question ID identifies one answer. The transcript keeps that answer on the matching tool row or shows it once as a separate row. Loading older pages and replaying events must preserve that rule.
- The composer shows the plan while it waits for a decision. The transcript shows the result. If a work, automation, or issue already has a card under a prompt, the linked items for that prompt omit the duplicate.
- A direct review command opens a guide in the client that started the review. The host saves the guide separately from the transcript. The card shows progress and the result. Stop cancels a running review.
- A row component is a `memo` component with props `{ store, row }`. It subscribes to its items (`useTranscriptItem`, `useTranscriptItems`).
- View state (expanded turn folds, expanded tool groups, the copied row) is in `FeedExpansion` with a listener for each key. It is not in `extraData`.
- The presentation rules stay: tool and agent grouping, the fold of a finished turn with retained replies, the live fold and the working row, tool group rows, tool call visibility (`showAll`, `hideAll`), compaction hiding, queued and sending rows. Tool labels come from `solus-core/features/threads/thread-work-log-presentation.ts`.
- A send is `controller.submit` and the Solus `SendOutbox`. Composer drafts are in a Solus draft store with a listener for each draft key; a keystroke writes one draft and renders only the input.

The session list uses the same idea: `SessionRow`, a `SessionList` store with a listener for each row key, and a layout whose data is keys and shelf markers.

## 6. Decisions made for the conversion

The research raised these questions. The answers follow "no users, simple first". A removed feature can come back later as a Solus feature.

- T3 features with no Solus backing are deleted, not converted: T3 relay, T3 Connect and Clerk cloud, T3 pairing catalog, the T3 outbox, the T3 terminal route, the T3 git and review paths, T3 source control settings, scheduled tasks, provider instance management, the T3 usage screen, the subscription usage widget, the client storage screen, the showcase capture, `zen` tool visibility, guest-pending rows.
- Hidden source control controls that have a Solus RPC but no adapter today are deleted now and connected later as new work.
- A host without the `sessionShell` capability is not supported. The old session directory path is deleted.
- Tool labels use the simpler Solus labels.
- Permission map: `orchestration:read` and `filesystem:read` → `host.use` and `host.files.read`; `orchestration:operate` → `host.use` (start of a session: `host.sessions.start`); `source-control:write` and `filesystem:write` → `host.git.write`; `settings:write`, `providers:manage`, `environment:maintain`, `access:*` → `host.admin`; terminal, relay, preview, and diagnostics scopes go with their dead features.
- Ids are plain strings (`hostId: string`, `sessionId: string`). The id types of T3 and `src/lib/ids.ts` are deleted.

## 7. Stages

Each stage keeps the typecheck at or below its start count. Stages 1 to 5 are done. Stage 6 is open.

1. **Composer fixes** in the current code: the scroll position must not move while the person types, and the keyboard must open smoothly.
2. **Dead code.** Delete the files that `index.ts` does not reach, then the T3 features of section 6 with their routes, state files, and config.
3. **Foundations.** `settle`, the error message helper, `HostQuery`, scoped key helpers, the clock; move the pure utilities from `packages/shared` and `packages/client-runtime` to `solus-core/lib/shared` and `solus-core/lib/client` with an import codemod; ids through `src/lib/ids.ts`.
4. **Features**, in parallel with exclusive file lists: conversation, session list and navigation, source control and files, settings and the rest. Each one moves its screens to Solus stores and deletes its adapter and state files.
5. **Teardown.** Delete the atom machinery, `src/connection/`, what remains of `src/solus/` and `src/state/`, `packages/`, `apps/`, Effect, the fork records; clean `package.json`, `pnpm-workspace.yaml`, the lockfile, `tsconfig`, `metro.config.js`, `gt.config.json`, and the scripts.
6. **Names.** Rename old identifiers and files to the Solus vocabulary.


## 8. What is proved and what is not

Proved on the work machine:

- **Typecheck.** `pnpm run typecheck` in `apps/mobile` (the `tsc` of the repository root) gives 51 errors. All 51 are in the root packages `packages/{contracts,client-core,document-model}` (`noUncheckedIndexedAccess`). `src` and `solus-core` have 0 errors. The count at the start was 67.
- **Imports.** No file in `src` or `solus-core` imports `effect`, `@effect/*`, `@t3tools/contracts`, `@t3tools/client-runtime`, or `@t3tools/shared`. The only `@t3tools/*` names are the native module packages.
- **Metro bundle.** `expo export:embed` (production mode, no minify) makes the JavaScript bundle for iOS (4,743 modules) and for Android (4,929 modules) with no error. This proves module resolution, the Babel and React Compiler transforms, `metro.config.js`, and the asset paths. The bundles contain no Effect and no Clerk code.
- **Install.** `pnpm install` passes with the new `package.json` and `pnpm-workspace.yaml`. 379 package names went out of the lockfile. No kept package changed its version. The patches of `react-native-keyboard-controller` and `@legendapp/list` are applied, and the installed files are equal to a clean package plus the patch.
- **Config loads.** `expo config` loads with 26 plugins. Expo autolinking finds each local module (58 on iOS, 57 on Android). The license generator runs (746 entries became 704; each removed entry is a removed package).
- **Temporary tests.** Each stage had temporary `bun test` files outside the repository (about 900 tests). Many compare the old function with the new function on generated inputs, for example: 73,486 checks for the five modules that moved last, 98,699 calls for the utility copies, 16,010 random transcripts for the feed builder. These tests are deleted with the work; the repository has no tests for the app.

Not proved. These need a build on a device:

- A native build: `expo prebuild`, pods, Gradle, and autolinking with the new dependency set (`expo-auth-session` and Clerk are gone).
- Any screen. No screen ran. Scroll, keyboard, and composer motion; row heights; fold and group animation.
- Each store subscription: a missed `notify()` shows stale data; an unstable snapshot loops.
- Persistence: keys, SQL text, and decoding of stored preferences and caches.
- The permission map of section 6.
- Frame timing. The render counts in section 9 come from reading the code and from tests of the stores, not from a profiler.

## 9. Results

Size: the app had about 1,551 source files at the start. `src` and `solus-core` now have 1,408 files and about 182,000 lines. `apps/mobile/packages/` (982 files, about 430,700 lines) and `apps/mobile/apps/` are deleted. The Git difference is 2,090 files, +16,552 and −559,599 lines.

The two reported defects:

- **Typing moved the reader's position.** Cause: `isScrollAtEnd` in `react-native-keyboard-controller` did not count the bottom inset. With the keyboard open, a reader up to about 434 pt above the end was "at the end", and each change of the composer height moved the list by one line (about 64 pt). Fix, in `patches/react-native-keyboard-controller@1.23.0.patch`: `isScrollAtEnd` has an `endInset` argument; the list moves only when the reader is 20 pt or less from the true end; when the padding gets smaller, the offset is clamped to the new maximum. Arithmetic for a 3-line grow and shrink with the keyboard open: at the end the offset goes 2614 → 2678 → 2614; 40 pt above the end it stays at 2574 (before: it went to 2638); 300 pt above it stays at 2314.
- **The keyboard did not open smoothly.** Cause: React rendered the screen body, the full feed, the workspace root, the header, and the request cards during the keyboard animation, and the composer height was React state. Fix: the composer height is a shared value; each of those components subscribes to the keyboard only when it needs it. By reading, between "will show" and "did show" no screen-level component renders.

Work for each event, by reading and by store tests:

| Event | Before | Now |
|---|---|---|
| One streamed token (2,001-item transcript) | all source rows copied, two full scans, a full feed render; builder 49.4 µs | one row renders; builder 1.7 µs; 0 feed notifications |
| One keystroke | drafts map copied, 5 to 7 text scans, 2 to 3 `ThreadComposer` renders, all drafts written as JSON | only the editor renders; one draft is written 300 ms after the last change |
| One session row status change | the list layout was built again | 1 row listener, 0 layout listeners |
| Start | 85 Effect or T3 modules loaded before the first frame; a `ManagedRuntime` with relay, HTTP, tracing, and persistence layers | `solus` is made synchronously; one key-value read and one SQLite read for each host |

## 10. Behavior that changed

Storage starts empty one time. The storage keys and the database file (`solus-client.db`) are new, and there is no migration: device preferences, drafts, saved views and filters, cached rows, and the offline cache of pull requests and history. The old files stay on the device and are not read.

A host without the `sessionShell` capability shows "Update Solus on this host to see its sessions."

Removed on purpose, because Solus has no data or no operation for them (each can come back as a Solus feature):

- **Composer:** a long paste that became an attachment; skill, model, and machine mentions; provider slash commands and `/clear`; the upload badge and retry; the live activity that started on send; Ultrathink.
- **Conversation:** the guest share bar; skill chips in the transcript (a `$skill` reference shows as text; Solus has no skill source for the phone yet); the citation sheet; the subagent bar and the side chats row; the auto-resume and snooze actions of the usage card.
- **Session list:** triage; "Turn into project"; the goal, last error, and subagent count on a row; "Start from remote" and the repository pickers of the old new-task flow.
- **Pull requests and git:** the "Bot comments" filter; "Watch PR"; fast-forward merge; update branch, revert, delete branch, thread reply and resolve, reactions, comment edit (the host has operations for most of these; they are new work); "New worktree" and merge-back in the git sheet.
- **Settings and routes:** Clerk sign-in and T3 Connect; the terminal route; the scheduled task routes of T3; the client storage screen; the component catalog; the subscription usage widget publisher.

Text: about 55 strings still say "environment" and about 88 say "thread". Many identifiers have the old names (`ThreadDetailScreen`, `environmentId`). This is stage 6. Each locale file has about 65 entries with no source string.

## 11. Open items

Decisions for a maintainer:

1. Review sheet reads check the session permission `read.diffs` only. A check of `host.use` also is possible, but it can stop a guest. Recommendation: no change.
2. The settings project filter has one choice for each folder. The same repository on two hosts gives two choices with the same label. Keep it, or make one choice for each project.
3. Skill chips in the transcript: accept text, or give the phone a Solus skill source.
4. Native modules with no JavaScript user: `t3-preview-tunnel`, `t3-terminal`, `t3-web-socket`, `t3-widget-expiry`, `t3-subscription-widget`, and the packages `@t3tools/mobile-review-diff-native` and `@t3tools/mobile-terminal-native`. A removal needs a native build.
5. Native-side T3 names: `modules/t3-*`, the native module and view names (`T3ComposerEditor`, ...), the `t3code` URL scheme that the app still accepts, the Android notification tags, the `T3CODE_*` environment variables in `app.config.ts` and `eas.json`, the cache folder names on the device. A rename needs a native build. The bundle ids, App Group ids, and the keychain group already use `sh.solus.mobile`.
6. Thirteen files have more than 1,000 lines (the repository rule says to split them): `conversation-controller.ts`, `github-emoji-aliases.ts` (data), `thread-list-v2-items.tsx`, `commandLabel.ts`, `AddProjectScreen.tsx`, `transcript-model.ts`, `Stack.tsx`, `composer-drafts.ts`, `solus-app.ts`, `AdaptiveWorkspaceLayout.tsx`, `paletteSearch.ts`, `SessionFeed.tsx`, `ThreadComposer.tsx`.
7. `zod` is not a dependency of the app; it resolves from the repository root, the same copy that `@solus/*` uses.
8. `scripts/sync-pierre-file-icons.mjs` and `scripts/sync-context-chip-icons.mjs` read T3 paths that are not in this repository. They did not work before this change.

Known and not fixed. Each needs a device to decide:

- **E1.** When the composer gets taller at the same time as the keyboard opens, the last 64 pt of the feed can stay below the composer until the next follow of the end. A design for a patch exists (share the last commanded offset between the two hooks of `KeyboardChatScrollView`). Do it only if device step 33 fails.
- **E2.** On iOS, `KeyboardChatScrollView` calls into LegendList two times for each keyboard frame through `runOnJS`. This was so before the change. A reduction needs two library patches.
- **E3.** A focus of the composer renders `ThreadComposer` one time at the start of the keyboard animation.
- **E4.** The iPad split-view root keeps its keyboard subscription.
- **E5.** On iOS 26, in a conversation that is shorter than the screen, the content can move up by the header height when a line is added. This was so before the change. The possible fix is `adjustedStartInsetCompensation` on the list in `SessionFeed.tsx`.
- **E6.** A streamed reply parses its Markdown again for each token. An appended row renders `SessionFeed` one time.
- **E7.** Up to 300 ms of typing is lost if the operating system stops the app with no background event.
- **E8.** The agent activity widget is registered, but its T3 publisher is deleted. No check shows that it gets data.

## 12. Device check

Do this on an iPhone build, then on an Android build. Steps with **(P1)** prove the two reported defects or check a known open item.

Build and first start:

1. `bun install` at the repository root, `bun run mobile:install`, then `APP_VARIANT=development npx expo run:ios` → no missing module, the app starts.
2. First start → lists, preferences, and drafts are empty one time.
3. Sign out and start again → Home does not stay in the loading state.
4. Open a deep link, a settings link, and a prompt link → the correct screen opens.

Pairing and hosts:

5. Add a host with a code, with no code, and with a wrong address → pairing, a clear error, a clear error.
6. Scan a QR code, then an empty one → "Invalid QR code" for the empty one.
7. Nearby hosts → a paired host is not in the list.
8. Pair a host that has no `sessionShell` → the update message.
9. Host detail: Reconnect, Forget → the state text follows the real connection state.

Session list:

10. Cold start, then start again → cached rows show immediately.
11. Settle, snooze, wake, then Undo → the notice closes after 5 seconds.
12. Long-press menu, Move, Arrange (drag, "Show more") → the order is saved; rows do not flicker.
13. Open a session that has an Unread mark → the mark goes away.
14. Filter by host and by folder, start again, then New task → the filter stays and gives the folder of the new task.
15. Search, open a result → the conversation opens at the message.

Conversation:

16. Open a long session → it shows the end.
17. Load older history → the position does not move.
18. Stream a reply at the end, then scrolled up → the list follows at the end; it does not move when scrolled up.
19. Stop a turn, then send a prompt → the stop notice stays with the first turn. The last failed turn opens by default.
20. **(P1)** Jump to a search result that is not loaded, then stream → the message is near the top; the follow of the end comes back.
21. Open a tool group above the visible area → no movement.
22. Make the host go offline, then online → the fork action comes back.
23. Approve, deny, and answer a request; answer one from the desktop → the card states are correct.
24. **(P1)** A request that waits on another person, immediately after the app connects → it does not show as your request.

Composer and keyboard:

25. **(P1)** Scroll 40 pt above the end, open the keyboard, type until the composer has 3 lines, then delete → the list does not move.
26. **(P1)** Do the same 300 pt above the end, and on an iPad with a hardware keyboard → the list does not move.
27. **(P1)** Do the same at the end → the last row stays immediately above the composer.
28. **(P1)** 40 pt above the end with a 4-line draft, delete all the text → no empty band below the last row.
29. **(P1)** Open and close the keyboard at the end, scrolled up, and during a stream → one smooth motion. In the React profiler: no render of the screen body, the feed, the workspace root, the header, or the request cards.
30. **(P1)** Send a four-line prompt with the keyboard open. In a new session the prompt moves into position below the header. In a long session the feed moves with the keyboard and stops above the composer. Check for a reversal, an empty band, or a flash of the scroll button. Drag the feed during submission and check that it stays where you put it. Repeat with Reduce Motion on and with a hardware keyboard.
31. Type fast with autocorrect, a CJK keyboard, and dictation. Check that the caret stays visible and a line wraps only once when the editor expands. Delete back to one line. In the profiler, check that `ThreadComposer` does not render for each key.
32. The `@`, `/`, and `#` menus in the middle of a text → the choice goes in at the caret.
33. **(P1)** At the end, focus a composer that gets taller on focus → the last line of the feed is visible (E1).
34. **(P1)** iOS 26, a short conversation, add a line → the first message stays below the header (E5).
35. Remove a chip; remove an attachment that has a reference in the text → the caret stays near its position.
36. Send online, then offline → the text goes away; when the send fails, the text comes back.
37. Queue: edit, cancel, send now, remove → the count is correct; images show.
38. Open the usage limits panel with the keyboard hidden, then focus the composer → no jump.
39. Type, send the app to the background, stop it, start again; then change the account → the draft is there; drafts of one account do not show in the other.
40. Android: open the app with a question card open → the short feed fits above the card.

Attachments, media, and files:

41. Attach a file; share from Photos and Files into the app → the attachment shows.
42. Open media, reconnect, change the account → media loads again or goes away.
43. Voice input in the middle of a text; cancel; with the permission denied → text at the caret; no text; a clear message.
44. Open a ZIP file, a ZIP file with a password (correct and wrong), "Add to chat" → each works.
45. Open a source file larger than 256 KB → text first, then highlight.

Pull requests, issues, review, git:

46. List filters and saved views, start again → they stay.
47. Merge and auto-merge; push, then look at the checks → the checks update.
48. Mark a file as viewed → the mark shows immediately.
49. Inline comment, labels, reviewers → saved; labels in one write.
50. Open the review sheet with the host offline → a clear notice.
51. Issues: "Load more", a comment → real data; a failure shows an error.
52. Start two git commands → the second waits for the first.

Settings, devices, background:

53. Change a preference, send the app to the background, stop it → the preference stays.
54. Change the language, cold start → correct on the first frame. Check one prompt-link error message in a language that is not English.
55. Notifications: the permission flow; tap a notification → the session opens one time.
56. Device preview: let the control lease expire → control shows as released.
57. Browser pane, localhost preview, attach a capture → each works.
58. Bring the app to the foreground → hosts reconnect.
59. Remove a host → its rows and icons go away.
60. Start offline → cached pull requests and history show.
61. iPad: selections come back after a restart; the sidebar follows the keyboard.
62. Android: launcher shortcuts; the bottom bar with the keyboard open.
