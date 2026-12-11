# Mobile source

This workspace contains the T3 mobile app, its workspace dependencies, native inputs and licenses. T3 Code is distributed under the MIT license in `LICENSE`. The source comes from `https://github.com/pingdotgg/t3code.git`. The initial Solus integration used upstream commit `194025ef11027c95b0d226a4d2bbdafb92279eab`.

`SOURCE_PATHS` lists paths in the upstream checkout. Files from upstream's `apps/mobile/` go directly in this folder. Other upstream paths stay relative to this folder. The workspace and app manifests share one `package.json`, and the app is the root importer in `pnpm-lock.yaml`. `SOLUS_FORK_REVISION` records the last imported Solus fork revision.

Make Solus mobile changes here. See `AGENTS.md` for the frontend and backend integration rules. Installation and tests use the source in this repository.

Completed tools in failed and usage-limited turns use the existing turn and tool group controls. The final reply and error stay visible when the turn is collapsed. [T3 Code #49837](https://github.com/pingdotgg/t3code/pull/49837)

The Solus feed adapter maps browser completion markers to T3's work log
notifications. The browser icon and disclosure use the existing native row.

Solus adds **Send and open next session** to the native Send button's long-press
menu on phones and tablets. The list order and end-of-list behavior follow
[T3 Code #49032](https://github.com/pingdotgg/t3code/pull/49032). Navigation
waits for the host to accept the specific reply.

Host pins follow the device-local ordering in [T3 Code #49354](https://github.com/pingdotgg/t3code/pull/49354). Solus stores pins and hidden hosts in mobile preferences because its connection catalog can sync across devices. The Solus host detail screen adds a hide switch. The Environments list can show hidden hosts for recovery.

The environment name follows [T3 Code #49799](https://github.com/pingdotgg/t3code/pull/49799).
The Solus environment detail screen uses its existing rename prompt and the host's administrator permission.
Solus keeps its separate saved and organization labels.

Session search takes its host scoping and result timing from [T3 Code #47191](https://github.com/pingdotgg/t3code/pull/47191). The T3 search adapter sends each environment's project paths to the Solus session search operation. It uses a repository key for a Workspace project that supplies one. Solus maps delegated children to T3's child lineage and keeps independent sessions and forks searchable. The native palette holds the message order when the user navigates, hovers, or presses a result.

Changing the host of a Solus draft uses a checkout of the same repository or
another container root of the same project. For a draft with a project, the
checkout must also belong to that project.
The existing T3 Environment screen keeps the current draft if there is no
match. It carries the Solus project selection when it changes the host.

The default iOS theme uses T3 Code’s light and dark palettes. Android
keeps the Solus workspace palette. `src/lib/solusThemeColors.ts` maps the workspace colors to T3's theme
roles. The existing generator supplies the native defaults and appearance
previews use their platform palette. On Android, Markdown callouts (`> [!NOTE]`) keep the
native admonition of `react-native-enriched-markdown`, with the Solus callout
colours of `SOLUS_CALLOUT_COLORS` in place of GitHub's; desktop and web read the
same colours from the `--solus-callout-*` tokens. The shared phone and tablet session row uses
the bundled Google Antigravity logo for Gemini sessions, including when the
Solus session record is available before the host's provider catalog.

Solus adds bulk deletion to **Settings → Worktrees**. The upstream client has
a command to remove a known Git worktree by path. Solus also lists its managed
worktrees and task folders for each selected host and applies its managed
deletion rules to the confirmed selection.

**Settings → Maintenance** shows Codex update toasts from the selected Solus host. It reuses the native toast and the existing host update subscription. The Solus host reports when its shared Codex process can switch versions. Upstream environment settings use the T3 provider update operation, which does not report this Solus process state.

Maintenance also shows who updates each agent on the selected host. It uses the existing update subscription and native settings rows. **Manage with Solus** installs and selects a Solus-managed copy after confirmation. The user can select the existing copy again. Upstream Maintenance has no Solus installation selector.

The Solus Usage settings route (`Settings → Agents → Usage`) shows remaining subscription limits across all connected hosts and configured provider instances (Claude Code, Codex, and Google Antigravity model groups) using the shared `@solus/client-core/usage-limits` model with T3-matching pace ticks, blocked-window suppression, pooled multi-account refill bars, Left/Used toggle, masked email reveal, and pull-to-refresh. Each Antigravity model group shows a separate meter for each reported quota window, as on desktop and web. The upstream T3 Usage screen reads T3 provider snapshots, which do not include Solus host seats or Antigravity quota.

Navigation visibility follows T3 Code #45136. The existing device preferences
save which of Pull requests and Issues are hidden. The two lists keep their
shared slot and Settings always provides a way to restore them. Solus keeps
Usage in Settings, so it has no Usage visibility control.

The vault (maintainer sign-off of `docs/plans/password-vault.md`, 2026-12-05). The upstream mobile client has no store of credentials on a host, so no upstream screen can show it. **Settings → Agents → Vault** (`src/solus/VaultSettings.tsx`) shows the vault of each selected host in the native settings rows, as Maintenance does: the items with their kind, field names, the apps that use them, and "Always allowed for agents"; the key protection line (`file` is a warning); and 1Password. A row opens T3's `Sheet` to edit the item (`VaultItemSheet.tsx`): values in the secure text input, where empty values keep the fields; "Always allow agents"; a reveal of one field with Copy, which lives only in the sheet's state and hides after 30 seconds; and delete after a confirm, with the host's refusal while an app binds the item. 1Password takes only a service account token on the phone (`VaultOnePassword.tsx`), because the desktop sign-in prompt shows on the host; a connected account links an item from `vaultOnePasswordItems`. Import (`VaultImportSheet.tsx`) reads a CSV file with the existing `expo-document-picker` and `expo-file-system`, parses it on the phone with `@solus/client-core/vault-import`, and sends only the chosen items in batches. **Import from 1Password** lists the items of the connected account; the host reads the chosen items with the 1Password SDK and keeps a copy of their values. `src/solus/vault.ts` reads `vaultList` once per host with `hostQuery`, again on `vault.changed`, when the app returns, and after a reconnect. A person who is not the machine owner sees the host's refusal. On the phone, the "Always allow agents" switch is in the item sheet, not in the list row: the row opens the sheet.

The Solus `request_secret` card (`solus-core/features/threads/PendingSecretCard.tsx`) offers the vault when the host marks the prompt `vault`. The plan names the T3 `src/features/threads/SecretRequestCard.tsx`, but the Solus card is the one that `RequestCards.tsx` renders, so the T3 card does not change. The card reads the same `vault.ts` query, picks the item that the agent named (`@solus/client-core/secret-vault`, shared with desktop and web), and opens T3's `Sheet` to pick another item or a field. A typed value can be saved to the vault with a name and "Always allow agents". An app secret request shows which app and secret it is for. `answerSecretRequest` sends `SecretAnswerValue`s: an item id and field, never its value.

A session that an automation started goes by its automation's current name in the thread header, as its list row does (approved by the maintainer). The upstream header shows the thread title, which for an automation run is the run's prompt. `useAutomationName` in `src/solus/runtime.ts` reads the same automation names that the list projection reads, and `use-thread-screen-data.tsx` puts that name in the header. Desktop and web use the same rule (`sessionName` in `packages/workspace-ui/src/lib/sessionUtils.ts`).

The **Add a skill** row of the Agent profile page opens two Solus screens (maintainer request, 2026-12-10; `docs/skills.md`). The upstream mobile client has no skill registry, so no upstream screen can show them. `src/solus/AddSkillScreen.tsx` has the search field and the popular skills of skills.sh, and `src/solus/SkillScreen.tsx` shows the `SKILL.md` of one skill with **Add to profile**. They use T3's search field, list rows, and Markdown text, and the host operations of `src/solus/use-agent-profile.ts`. The words for a skill that the host cannot read come from `@solus/client-core/skill-reader-notice`, shared with desktop and web.

The Agent profile page shows the installed MCP servers on the selected environment. T3 Code [groups configured servers on the web](https://github.com/pingdotgg/t3code/pull/49729) and has no mobile Tools page. Solus uses its existing mobile Settings controls and scoped host queries for the installed list and connection state. Profile entry actions still apply to the synced profile.

The header of a project thread has a Solus **MCP servers** menu (product decision, 2026-11-29; `docs/plans/project-mcp-servers.md`). The upstream mobile client has no MCP server list of a host, so no upstream screen can show it. The place of the menu is the session's project when it has one, else its project folder. The top line gives the count that joins the runs there. Each server shows "All projects", "This project", the member folder that has it, or "Replaced here", and a press turns it on or off in that place only through `integrationUpdate({ id, inPlace })`. `src/solus/use-mcp-project-menu.ts` reads `integrationList` and `integrationPlace` once per host and place, reads them again on `integration.changed`, and uses the shared rules in `@solus/client-core/mcp-scope`. The entry does not show for a chat, for a place with no server, or for a host without the integration methods.

When the thread header has more than one menu (Git controls, Terminal, MCP servers), they go into one ellipsis **More actions** menu, with each menu as a submenu and its status line as the first row (maintainer request, 2026-11-30). Upstream shows each menu as its own header button. With one menu, the header shows that menu as upstream does. `overflowMenu` in `src/features/threads/ThreadHeader.tsx` builds it. The MCP servers menu uses the `point.3.connected.trianglepath.dotted` symbol (a network on Android) in place of the cable connector.
Project scope (2026-11-29): the menu reads its scope from the host's `integrationPlace`, not from `listFolders`, so a project session follows the project switches only.

Atlassian through the Atlassian CLI (maintainer request, 2026-12-01; `docs/plans/atlassian-cli-server.md` §15). The upstream mobile client has no MCP server setup, so no upstream screen can show it. The Agent profile page has one **Atlassian** row below "Add an MCP server" (`src/solus/AtlassianConnection.tsx`). It opens T3's `Sheet` for the host that the page checks servers on. The sheet first asks for the connection method. **Rovo MCP server** reads the address from the host's catalog (`integrationCatalogList`) and adds it with the page's own add (`addServer`), unchanged. **Atlassian CLI** calls `integrationCreate` with the address `solus:atlassian-cli`, then `integrationCliSetup` with `install`. The sheet then shows the steps Install, Sign in, and Choose site (`src/solus/AtlassianCliSteps.tsx`), and for a complete setup the account, the site, the CLI version, the "Rovo commands" switch, and "Sign out" (`integrationDisconnect`). A setup that is not complete has "Remove the Atlassian CLI server" (`integrationRemove`). The host owns the setup: `src/solus/use-atlassian-cli.ts` reads it with `hostQuery` (again on `integration.changed`, when the app returns, and after a reconnect), follows `integration.cliSetupChanged`, and keeps the copy with the highest revision of one connection. The step list, the progress text, and the time left are in `src/solus/atlassian-cli-setup.ts`. The phone opens the sign-in page; it opens it by itself only when the code is the direct result of a tap. These are not on the phone: a tools step (the phone has no page for the tools of an MCP server), a change of the site of a complete setup (the setup record gives the list of sites only before the first choice), and a connect card in a conversation (the phone shows none for an MCP server).

Host availability (maintainer request, 2026-12-07; `docs/plans/host-availability.md`). The upstream mobile client has no Solus account directory and no host availability, so no upstream screen can show them. **Settings → Environments** has a Solus section above the environment list (`src/solus/FoundHostsSection.tsx`). When the phone is signed in, each found host with no answer shows "<host> is available. Connect it?" with Connect and Not now, and each host with the answer Not now shows in "Not connected" with Connect. The answer is the personal setting `foundHostAnswers`; `solus-app.ts` gives it to the host catalog each time the personal settings change. The host detail page has an **Availability** section (`src/solus/HostAvailabilitySection.tsx`) for the owner of a personal host: Local only, Reachable from my devices, and Connected to my account. Connected calls `hostAccountConnect` with the phone's account token for that host; Reachable calls `hostAccountDisconnect`. The phone cannot set Local only, because it needs a local connection. The section also has **Share this computer's address** (`src/solus/HostAddressSharingRow.tsx`, 2026-12-09), which calls `hostAddressSharingSet`. A found host that does not share its address shows in "Address not shared" with Check again, not with Connect.

For an upstream update, compare the new T3 revision with the previous import over the paths in `SOURCE_PATHS`. Apply the relevant changes in an isolated Solus checkout. Keep the production app identity, the local `solus-core` import, the LAN module, and these workspace instructions. Review changes to the native package manifest, native inputs, patches and workspace dependencies. Install with the frozen lockfile, run the mobile checks and export both native bundles. Record the tested revision with the update.

The native checkout tree adds **Copy path** to the row's long-press menu. It uses the existing native menu and clipboard controls. Upstream [#43360](https://github.com/pingdotgg/t3code/pull/43360) adds the same action to the web file tree.

The host details screen uses the native text prompt to rename a saved
environment. T3 Code [#31948](https://github.com/pingdotgg/t3code/pull/31948)
describes the existing mobile bearer connection form. Solus stores the label in
its host list so it can rename hosts with any saved route. The name of an
organization cloud host opens its Solus Cloud settings.

The fork import through T3 Code revision `620cf4770d992d642f822a13dc2539c2605a3500` uses the saved Solus candidate `c64d1f0ab74698d6d03006cf255e995cb0159176`. Its changes were applied to the promoted app with a three-way merge. Composer file links with punctuation also include the separate T3 Code fix `0d2d6a0233ff8e84c2ee287d4a9533633d7acff3`. Password-protected ZIP archive unlocking and Android PDF password entry follow T3 Code PR #44008 (`@zip.js/zip.js@2.25.0` with the Hermes codec-import patch, `FilePasswordPrompt`, `ZipArchiveView`, and `PdfPreview.android.tsx`).

Mobile extends T3's image paragraph rule to screenshots on a separate line beside a caption. The native image view draws a cached bitmap as soon as it is ready. The loading label sits behind the bitmap while the load event is in flight.

The Solus chat composer keeps external links from native rich text transfers.
T3 Code PR #42469 implements this behavior in its web composer. Solus reuses
its native paste context event for rich paste and text drop. The iOS and Android
editors continue to handle images and copied context through their existing
paths. Rich link recovery needs one native item with both HTML and plain text.

## Conversation layout stability

Approved by the maintainer on 2026-12-03. To prevent layout shifts in the
mobile conversation view as asynchronous controls, images, timers, and history
states settle, Solus carries four upstream UI adjustments:

- **Thread header slots (`src/features/threads/ThreadHeader.tsx`).** Project
  and chat headers with menus always use the single ellipsis **More actions**
  menu (`overflowMenu`) from the first frame instead of switching from a lone
  menu icon to an ellipsis when `mcpMenu` or `workspaceMenu` arrives. When a
  header already has a menu, **Running servers** joins **More actions** as a
  menu item instead of inserting a late trailing toolbar button.
- **Feed image frames and width context (`src/features/threads/ThreadFeed.tsx`).**
  `viewed-images` and `ThreadWorkLog` provide `MarkdownImageAvailableWidthContext`
  on the first render so images size immediately instead of waiting for
  `onLayout`. Direct markdown images pass `keepInitialFrame`, and
  `MessageImage` holds its initial aspect frame when `handoff` is absent
  instead of resizing after `onLoad`.
- **Live timers and work-log copy badge (`src/features/threads/ThreadFeed.tsx`,
  `src/features/threads/ThreadInlineFilePreview.tsx`,
  `src/features/threads/thread-subagent-group.tsx`,
  `src/features/threads/worktree-setup-card.tsx`,
  `src/features/threads/thread-work-log.tsx`).** Live elapsed timers and audio
  playback timestamps render with React Native's system `Text` and
  `fontVariant: ["tabular-nums"]` so DM Sans on Android does not jitter. The
  work-log **Copied** indicator renders as an absolute overlay on the trailing
  edge instead of inserting inline flex content.
- **History load controls and iOS button slot (`src/features/threads/ThreadFeed.tsx`,
  `src/components/ui/Button.tsx`).** `ThreadFeedLoadEarlierControl` and
  `ThreadFeedGapControl` keep their idle button labels while loading (relying
  on the spinner and `busy` accessibility state), `ThreadFeedLoadEarlierControl`
  reserves a one-line error slot (`min-h-4`), and iOS `Button` wraps its
  icon/spinner slot in a fixed `h-5 w-5` box so toggling `loading` does not
  change button width.
- **Send-path continuity and smoothness (`src/features/threads/ThreadFeed.tsx`,
  `src/features/threads/ThreadDetailScreen.tsx`,
  `src/features/threads/ThreadComposer.tsx`,
  `src/features/threads/NewTaskHero.tsx`,
  `src/features/threads/ThreadOpeningColumn.tsx`,
  `src/features/threads/finish-draft-submission.ts`,
  `src/lib/threadActivity.ts`,
  `src/solus/session-feed.tsx`,
  `src/solus/conversation-feed.ts`,
  `src/solus/use-thread-screen-data.tsx`,
  `solus-core/features/conversation/conversation-controller.ts`).** Connected
  plain-text sends write directly to the optimistic transcript instead of
  staging through `pendingText` and swapping `pending-fold` for `run-fold` on
  host acknowledgement, and `conversation-feed.ts` skips unchanged
  `sending` → `sent` confirmations. `sessionFeedSummary` supplies scalar feed
  facts to screen chrome while `ThreadFeedProps.feedAtom` isolates live
  streaming updates to `ThreadFeed` alone, eliminating streaming re-renders in
  `ThreadContent`, `ThreadHeader`, `ThreadDetailBody`, `RequestCards`, and
  `ThreadComposer`. `ThreadFeed` stays pre-mounted behind `DraftViewport`
  (with `suppressEmptyPlaceholder`, stable `dataKey`, and a 140 ms `FadeOut`
  hero exit) so sending a new session avoids cold-mounting the list or
  re-entering `settling`. `ThreadDetailScreen` coordinates iOS draft keyboard
  dismissal through `afterSubmittedRowLands`, keeps multi-line composer
  collapse animated on send/blur, guards subpixel composer-height updates,
  reuses empty arrays for stable props, and skips the no-op Android
  `flushPendingInput()` await on tap. `ThreadComposer` and
  `ProjectThreadHeader` are memoized, `use-thread-screen-data.tsx`,
  `RequestCards.tsx`, and `ThreadOpeningColumn.tsx` compile cleanly with React
  Compiler, and `presentationRestart` reuses cached earlier turns across
  runless sends and turn completions.

## Mobile thread sync and open latency

Approved by the maintainer on 2026-12-03. To accelerate thread list sync and
thread open latency on mobile beyond the upstream fork:

- **SQLite cold-start DDL skip (`src/persistence/mobile-database.ts`).** Skips
  the exclusive `CREATE TABLE IF NOT EXISTS` write transaction on warm launches
  when `PRAGMA user_version` is current and `client_cache` already exists.
- **Multi-host release window (`packages/client-runtime/src/state/steadyShells.ts`).**
  Reduces `STEADY_SHELL_RELEASE_WINDOW_MS` from `2_000` ms to `250` ms so a
  fast host's fresh thread list is not held back for two seconds when another
  host is slow or offline.
- **Home list render stability (`src/features/home/HomeRouteScreen.tsx`,
  `src/features/home/HomeScreen.tsx`, `src/features/threads/useThreadListV2.ts`).**
  Passes pre-sorted `projectFilterOptions` from `HomeRouteScreen` to
  `HomeScreen`, memoizes `projectByKey`, `v2ProjectTitleByProjectKey`, and
  `v2ExtraData` to avoid invalidating visible list rows on unrelated renders,
  and filters active non-archived threads once per update.
- **Deferred secondary thread chrome RPCs (`src/features/threads/ThreadRouteScreen.tsx`,
  `src/features/threads/ThreadDetailScreen.tsx`, `src/solus/use-deferred-mount.ts`).**
  Defers secondary chrome/toolbar RPCs (`sessionWorkspace`,
  `runningServersWatch`, `gitRefreshState`, `integrationList`,
  `integrationPlace`, `deviceState`, `browserListPages`) via
  `InteractionManager.runAfterInteractions` until the push transition and first
  conversation paint complete.

## Mobile cold start to thread page

Approved by the maintainer on 2026-12-05. To eliminate JS evaluation, storage,
cloud directory, and screen-mount bottlenecks between cold launch and the first
painted thread page:

- **Metro `inlineRequires`, lazy screens, and conditional polyfills
  (`metro.config.js`, `src/Stack.tsx`, `src/App.tsx`,
  `src/features/cloud/CloudAuthProvider.tsx`, `src/i18n/intl-polyfills.ts`,
  `src/i18n/I18nProvider.tsx`, `src/features/shortcuts/appShortcutsRuntime.ts`).**
  Enables `inlineRequires: true` in Metro, loads all non-boot screens in
  `Stack.tsx` via typed `lazyScreen` wrappers so cold start evaluates only Home
  and Thread, skips `@clerk/expo` when `publishableKey` is absent, guards
  FormatJS `Intl` polyfills and loads non-English plural-rule data on locale
  activation, and defers app update checks and Android recent-shortcut DB
  hydration until after interactions.
- **Synchronous preferences and workspace selection boot
  (`src/persistence/mobile-database.ts`, `src/persistence/mobile-preferences.ts`,
  `src/solus/session-shell-store.ts`, `src/state/preferences.ts`,
  `src/features/layout/workspace/workspace-selection-store.ts`).**
  Shares one `openDatabaseSync("t3code-client.db")` handle to read saved
  preferences synchronously on frame 0 so `mobilePreferencesAtom` and
  `AppearancePreferencesProvider` do not wait for the async Effect runtime or
  Keychain fallback before hiding the splash screen, and skips the
  `firstNativeLayoutMetrics` wait in `launchWorkspaceURL()` on iPhone and when
  iPad split columns are already known synchronously.
- **Synchronous SQLite history cache and cached host catalog boot
  (`packages/client-core/src/offline-cache.ts`,
  `packages/client-core/src/host-catalog.ts`,
  `solus-core/platform/offline-cache-sqlite.ts`,
  `solus-core/features/threads/session-cache.ts`,
  `solus-core/features/hosts/host-registry.ts`,
  `solus-core/features/hosts/host-connections.ts`,
  `solus-core/app/solus-app.ts`).**
  Adds `getSync` / `readWithSizeSync` so `MobileSessionCache.historySync()`
  reads cached `SessionHistoryPage` rows directly from SQLite on cold start,
  and persists a scope-keyed non-secret host catalog snapshot (`listings` and
  `directory` only; tokens remain in Keychain) so hosts exist synchronously on
  boot while `HostConnections` holds WebSocket dialing until Keychain
  credentials finish loading (without waiting on Solus Cloud HTTPS directory
  round-trips).
- **Direct thread open and faster paint reveal
  (`solus-core/features/conversation/conversation-controller.ts`,
  `solus-core/app/solus-app.ts`, `src/solus/use-thread-session.ts`,
  `src/state/threads.ts`, `src/features/threads/ThreadFeed.tsx`).**
  Fixes `largeOpening` so cold-start `syncCached` is accepted, skips the
  `readTimedCache` delay on definitive sync cache misses, stops blocking
  conversation readiness on `modelProfilesStatus`, removes the
  `waitingForFirstPage` screen-swap gate so `ThreadContent` mounts in parallel
  with first-page fetches, pre-warms `sessionDetailAtom` instead of building an
  unused `OrchestrationV2ThreadProjection` in `startOpeningEnvironmentThread`,
  and lowers `ThreadFeed`'s `landingFallback` from `1000` ms to `180` ms.

## Mobile transition, media, paste, and sync smoothness

Requested by the maintainer on 2026-12-06. To remove UI snapping, layout shifts,
and stalls across draft/existing sends with media and HTML artifacts, media
picking and pasting, and app startup/reconnect:

- **Non-blocking media sends and handoffs (`src/features/threads/finish-draft-submission.ts`,
  `src/solus/use-thread-screen-data.tsx`, `src/solus/upload-images.ts`,
  `src/solus/MessageVideo.tsx`, `src/lib/sentVideoHandoff.ts`,
  `src/features/threads/ThreadFeed.tsx`,
  `solus-core/features/conversation/conversation-controller.ts`,
  `solus-core/features/conversation/lib/message-attachments.ts`,
  `solus-core/features/conversation/lib/transcript-model.ts`).**
  `submitNewTaskDraft` clears and resolves immediately when `onSaveError` is
  supplied (restoring the draft on failure), `ConversationController.submit`
  runs `pending.keep()` in parallel and skips unchanged attachment updates,
  queued sends show optimistically with local media before the host queue echo,
  `uploadedMessageAttachments` keeps `localUri` for videos and real dimensions
  and `hostPath` for images across local-to-host confirmation, and
  `MessageVideo` retains its resolved URI across re-projections.
- **Feed video, HTML artifact, and list stability
  (`src/components/VideoThumbnailImage.tsx`, `src/lib/videoThumbnails.ts`,
  `src/features/threads/HtmlRenderWebView.tsx`,
  `src/solus/AssistantReplyMarkdown.tsx`, `src/features/threads/ThreadFeed.tsx`).**
  `VideoThumbnailImage` uses a structural `Equal`/`Hash` key for `Atom.family`
  and skips the `onLayout` frame gate on Android; `videoThumbnails.ts` deduplicates
  in-flight extractions with bounded concurrency and supports cache-key aliasing
  from composer tiles to sent messages; `AssistantReplyMarkdown` defers WebView
  mounting while a trailing HTML fence is still streaming, preserves measured
  heights across live thread-link rewrites, and caches measured inline heights;
  and `ThreadFeed` disables `initialScrollAtEnd` when `startedAsDraft` is true
  (avoiding LegendList's 2-second hidden initial-scroll timeout on first-prompt
  draft sends), memoizes `listAppearanceData` and `listExtraData`, and receives
  memoized `contentPresentation`, `contentSideInsets`, `queuedMessages`, and
  callbacks from `ThreadDetailScreen` and `use-thread-screen-data.tsx`.
  `afterSubmittedRowLands` dispatches synchronously when the submitted row is
  already laid out and bounds each frame wait so iOS keyboard dismissal cannot
  stall.
- **Fast media picking, native image/video paste, and smooth composer motion
  (`src/lib/composerImageFit.ts`, `src/lib/composerImages.ts`,
  `src/solus/composer-media.ts`, `src/features/threads/useSubmitAfterNativeImages.ts`,
  `src/components/ComposerAttachmentStrip.tsx`, `src/components/ComposerSurface.tsx`,
  `src/features/threads/ThreadComposer.tsx`, `src/features/threads/ThreadDetailScreen.tsx`,
  `src/components/ComposerEditor.tsx`, `src/native/T3ComposerEditor.native.tsx`,
  `modules/t3-composer-editor/ios/T3ComposerEditorView.swift`,
  `modules/t3-composer-editor/android/src/main/java/expo/modules/t3composereditor/T3ComposerEditorView.kt`).**
  Image picking and pasting avoid full-file Base64 bridge reads via header-only
  dimension probing, `renderPhotoFile`, and fast partial-sample SHA-256 digests,
  process selections in parallel with video preparing placeholders, preserve
  insertion order without head-of-line upload blocking, quantize transfer
  progress to whole percentages, animate attachment chips and `composerInset`
  grow/shrink smoothly without the 220 ms opening delay, and stage pasted/dropped
  images and videos off the main thread on both iOS and Android.
- **Startup, reconnect, and sync continuity (`src/features/home/HomeScreen.tsx`,
  `src/features/threads/ThreadNavigationSidebar.tsx`,
  `src/features/threads/use-thread-list-v2-shelf-preferences.ts`,
  `src/features/home/home-list-options.ts`,
  `src/features/threads/thread-list-v2-items.tsx`,
  `src/features/home/WorkspaceConnectionTitle.tsx`,
  `src/features/threads/thread-route-hydration.ts`,
  `src/solus/workspace-state.ts`, `src/solus/runtime.ts`,
  `solus-core/platform/expo.ts`, `solus-core/features/threads/thread-list-state.ts`,
  `solus-core/features/conversation/conversation-controller.ts`,
  `packages/client-core/src/ws-transport.ts`).**
  Settles launch splash from split-view sidebars and empty home views, defaults
  the Working shelf to enabled before preferences finish loading, keeps saved
  environment filters until hosts populate, avoids remounting `ThreadSwipeable`
  on disconnect/reconnect, ignores brief iOS `inactive` bounces, probes sockets
  after background resume with a 2 s timeout, wires live network reachability
  into workspace status with native-driver fade-in/out, defers thread-list reset
  clearing until the live shell snapshot arrives, preserves scrolled conversation
  history across idle reconnects, and keeps reconnecting threads in the
  hydrating state.

## Agents that are not connected

Approved by the maintainer on 2026-12-02. On a host where each person runs
turns on their own login, the host says when this person has not connected an
agent (`AgentMetadata.needsConnection`). Desktop and web keep that agent
selectable and offer the connect in its place. Two T3 interactions change so
the phone and tablet do the same:

- **Model sheet.** `ProviderGroup.noticeAction` puts a button beside a provider
  section's notice in `ThreadSettingsSheet`. The Solus adapter
  (`solus/ThreadSettings.tsx`) keeps the models of an agent whose only lack is
  the connection, and its "Connect <Agent>" runs the seat sign-in that `/login`
  runs (`AgentAuthFlow`). The sheet leaves out an agent that is unavailable for
  any other reason, unless the session already runs it.
- **Composer.** `ThreadComposerProps.connectToSend` replaces the send button
  with "Connect <Agent> to send" (`solus/ConnectToSendButton.tsx`) while the
  session's agent is not connected and no turn runs. It runs the same sign-in.
  What was written stays. `solus/use-host-machine.ts` follows the host's
  machine facts, which read again on `host.seatChanged`.

## Away-host card

Requested by the maintainer on 2026-12-03, with the same card on desktop and
web. T3 shows "Messages not cached" (`projectThreadContentPresentation`) when
a thread has no rows and its environment is not connected. T3 has no read-only
copy of a conversation, so it cannot show one. When the run host is away and a
started session has no rows, `useThreadScreenData` gives `ThreadFeed` the
`away-host` presentation in its place (`solus/use-away-host-card.ts`,
`features/threads/AwayHostCard.tsx`). The card has a host row (the host's
operating system mark, `hostReadinessCopy`, and its action) and a Solus Cloud
row while someone is signed in (`awayHostCloudText` from client-core). The
card reads the copy through `ConversationController.readCloudHistory`. When
the copy has rows, the feed shows them in place of the card. While the card
shows, the floating connection status above the composer is hidden, so the
screen names the host once.

## Text Appearance fonts

The phone and tablet Appearance screen uses T3 Code #43840
(`c959fac84`). It stores the app and monospace choices in device
preferences. The app, composer, Markdown, file reader, and native diffs
use the selected font. iOS defaults to the system family. Android
defaults to DM Sans. The code font can use the system family or
MesloLGS NF. This setting has no host operation.

## Public T3 Code partial import through 2026-12-01

Compared public main `89ba000739860234ab35d78ea70b9084c81d23c7` with full
import `620cf4770d992d642f822a13dc2539c2605a3500` over `SOURCE_PATHS`.
Prepared the selected changes against Solus main
`19b6ccd4d0604443cbe5d875eba950c95799db5b`, which already includes the
November 30 partial import, Text Appearance, and Continue on another host.
The full comparison base stays at `620cf4770d992d642f822a13dc2539c2605a3500`.

- **Search and archive (#46671, archive part of #46736).** The Android
  phone toolbar and tablet sidebar toolbar use the shared `AppBar` and
  `SearchField`. Late query updates cannot replace newer typed text. The
  archive screen uses distinct menu keys for All environments and a host
  named `all`. The registered archive route still reads snapshots through
  `sessionRecordList` and restores through `listActions.unarchiveThread`
  and the personal `sessionUpdate` operation.
- **Issues (#46199).** Both workspace layouts mount `IssuesScreen`. It
  reads the first pages with `useIssueList` and uses
  `applyIssueContinuations` to accept a page only if its first page and
  cursor still match. The Solus adapter also checks the current account and
  connection scope before accepting a reply. The existing `issuePages`
  adapter still reads `issuesList` or `issuesSearch` and retains the
  explicit retry for a failed continuation.
- **Pull requests and review (#46274, #43913, #45734).** The workspace PR
  list uses the existing query and paging state. Its local search matches
  canonically equivalent accents, and the filter menu and registered
  filter search sheet show the correct colors for labels such as
  `constructor` and `__proto__`. The scope check still clears cached
  label colors on account change. The registered PR file route and
  session review use the shared native diff adapter, which stops moving
  obsolete comment anchors to the last line. Solus still resolves the PR
  and its file reads on the selected host.
- **Git, Markdown and previews (#46183, #46246, #46176, #46275, #46658,
  #45321, #39530).** Both layouts use the same thread Git menu, which keeps
  flag emoji whole in shortened branch names. The checkout actions keep
  their host checks. Thread Markdown and the registered file reader use
  shared parsing and preview components. File links with a pipe in a table
  stay clickable. Inline SVGs accept base64 URL fragments, scientific
  notation, and a single dimension with a viewBox. Previews keep the dot in
  BMP, ICO and TIFF names. The shared Android full-screen viewer uses
  `expo-image` when React Native cannot decode the image. The lockfile
  adds that peer to the existing viewer patch. File and attachment paths
  still use `readProjectFile` and scoped `assetCreateUrl`. The HTML preview
  also uses the same full-screen viewer.
- **Solus test fix.** The inline pinch and pan tests now run on iOS. An
  Android test verifies that tapping the image opens its full-screen
  preview. Both iOS-only tests had failed under the Android configuration
  on captured main.

### Follow-up on the same public revision

Prepared against Solus main `f25c0abbbc788e4963a9964c6634a491a00f0fcc`.

- **Session list scrolling (#46300).** Phone Home and the tablet sidebar
  report drag and momentum through T3's shared scroll gate. The active
  Solus `SessionShells` applies live `sessionShell.changed` replies as they
  arrive. It defers serialization and SQLite writes during scrolling, then
  saves the latest snapshot once per host. A scope change invalidates the
  deferred write. Cold and warm reads use the existing shell store and
  `sessionShellOpen` cursor. Both routes already receive action permissions
  from their list state, so this does not add row subscriptions.
- **Issue comment drafts (#46405).** Both layouts use the registered
  `IssueRouteScreen` and T3's shared comment draft and post handlers.
  Drafts are scoped by account, organization, host and the stable Solus issue
  ID from the detail response. An interrupted
  or failed post keeps the text and audience, and forgetting a host removes
  its drafts. The Jira composer still requires an explicit first audience
  and defaults to Internal note after a successful send. The selected host
  still authorizes and posts via `issuesComment`. It returns a posting error
  to the composer so a rejected comment stays in the draft.
- **Cut and paste of composer files (#46398).** Saved sessions and drafts
  use the same `ComposerEditor` and clipboard importer on phone and tablet.
  The editor keeps its bounded undo history for the current draft. If the
  cut removes the file's last chip, the importer can still copy its retained
  local bytes without asking the host. The lookup belongs to that editor's
  draft, host and account. A scope change cancels the import. The existing
  upload registry still stages the file when the prompt goes to the host.

The focused mobile tests passed 106 cases in each platform configuration.
The shared issue suite passed 13 cases and two host shell test files passed
on SQLite. The root and mobile frozen installs passed. Expo exported
production Hermes bundles for both `sh.solus.mobile` configurations.
Device timing was outside this check.

Remaining work:

- **Queued attachment edits (#46217).** The active composer saves through
  `saveHostQueuedRunEdit` and `HostApi.sessionQueueChange`.
  `QueuedPromptSnapshot` has prompt text and attachments. It has no
  structured composer context that associates an original inline chip
  with a queued attachment ID. The upstream
  `keptQueuedEditAttachments` and `resolveQueuedEditPayload` rely on
  those records. The host must preserve those bindings from the initial
  send through queue reads and revisions.
- **Linked sessions (#46702).** `LinkedThreads` in `IssueRouteScreen`
  and `usePullRequestThreads` read T3's `issues.linkedThreads` and
  `pullRequests.linkedThreads`. The Solus adapter does not supply those
  capability flags and scoped reply shapes. Updating the vendored
  navigation helper alone does not change the active Solus flow.
- **Full merge.** T3's connection and shell sync changes (#46295) use a
  different subscription and reconnect protocol. Port any remaining gains
  through the active Solus `sessionShellOpen` flow. The wider native
  dependency and provider changes still need integration. The full comparison
  found overlapping app configuration, workspace manifests, native archives,
  patches, and Solus route code.

The root and mobile frozen installs passed. The focused mobile tests
passed 312 cases in the iOS configuration and 311 in the Android
configuration. Six host test files passed on SQLite. The mobile type
check reported the same 63 errors on a clean copy of captured main before
and after the import. Expo produced iOS and Android production Hermes
bundles. Both identifiers are `sh.solus.mobile`. Device interactions and
native builds were outside this check.

## Public T3 Code partial import through 2026-11-30

The selected mobile changes were compared with full import
`620cf4770d992d642f822a13dc2539c2605a3500` at public main
`6c54e7d9ecc0d242ddff634b8461d887aafac540` and prepared against Solus main
`d9a4138131fa9a60a404bf6b40cf062f1ca9773d`. The full import base stays at
`620cf4770d992d642f822a13dc2539c2605a3500`.

- **Draft share queue (#42597).** Phone and tablet open the mounted
  `ThreadRouteScreen`. `IncomingShareProvider` hands each pending share to
  that draft through T3's `incomingShareImports`. The importer reserves,
  saves, and acknowledges a share in that order. A scope change before
  acknowledgement undoes the import and releases its reservation. T3's
  composer displays the saved text and attachment chips. When the user
  sends the prompt, Solus stages those files through the existing
  `ConversationController.attach` and upload registry. The host still
  checks the file and admits the prompt. A retry reuses the draft attachment
  IDs.
- **Checkout and file queries (#45614, #45817, #43492).** The active composer
  retains the last matching file results while the same account, connection,
  and checkout or folder set waits for a longer query. Both layouts reuse
  `usePaginatedBranches`. Its `mergeBranchRefPages` keeps a local branch
  when a remote ref has the same name. File links recognize GitHub-style
  line ranges. Solus still owns the file permission and checkout
  confirmation.
- **HTML renders (#44315).** The inline and full-screen WebViews open
  images in T3's `FilePreviewModal`. The bridge retains the signed URLs
  from the render and accepts embedded image data. A cross-origin HTTP image
  cannot open in the native reader. The preview closes when the source URL
  changes. The Solus render URL, measured height, and expanded reader stay.
- **Session rows (#45832, #46073).** Phone Home and the tablet sidebar use
  T3's lazy swipe-action mounting. Their existing Solus actions still
  update the selected host. The queue button announces one message in
  the singular. Earlier provider icons and host-warning dismissal were
  already present on the captured main.
- **Pull requests, reviews, and issues (#45379, #45729, #45754, #45784,
  #45030).** The active PR file route and session review use T3's native diff
  loading and header rules. Closing an inline comment editor keeps the
  diff open if the draft saves later. Viewed state supports file names that
  match inherited object properties, and PR description checkboxes work
  after a byte order mark. The Jira composer returns to Internal note
  after a successful send. A failed send keeps the draft and audience.
  The mounted PR and issue routes keep their Solus repository, head,
  account, and host checks.
- **Native dependencies.** LegendList 3.9.0 includes the upstream patch
  and the Solus bottom-aligned first-page layout from the previous version.
  Reanimated 4.8.0, Worklets 0.14.0, and Clerk native components 0.4.8 use
  the upstream patches. The Solus render measurement script and production
  app configuration are retained.

Remaining host and route work:

- The T3 draft queue can retain a first prompt with attachment bytes while
  offline. The active Solus `ThreadRouteScreen` calls
  `submitNewTaskDraft` and `enqueueHostThreadMessage`, whose outbox
  stores an admitted send after attachments stage. The Solus outbox has no
  durable local-file payload for a first send before its host is reachable.
  A share stays in the saved draft when that send cannot stage.
- `listCheckoutRefs` still pages a snapshot from the Solus
  `HostApi.worktreeBranches` read. The host reply does not take a query and
  limit or return a continuation cursor like T3's `vcs.listRefs`.
- T3's `ThreadHandoffSheet` calls `threadHandoffEnvironment.start` with
  a linked destination and checkout. The Solus selected-host adapter has
  no operation to admit and transfer that session across hosts.
- Offline settle and snooze in T3's `createThreadTriageOutbox` replay a
  command ID against a synchronized shell observation. Solus `listActions`
  completes the saved session tree at each session's home or calls `snooze`
  on the selected host. Its
  `sessionUpdate` operation does not accept the idempotent command ID and
  observed triage revision. Archive restore still uses
  `listActions.unarchiveThread` and the scoped `setArchived`.
- The independent Text Appearance font picker and the broader upstream
  Markdown font configuration are outside this partial import. The local
  Markdown renderer and callout palette stay in place.

Frozen root and mobile installs passed. The focused mobile suites passed
154 tests with each platform configuration on clean Solus main with the
import. The primary checkout passed 163 tests per platform, including
archive restore. Five focused host test files
and the iOS native diff harness passed. The mobile type check reported the
same 63 errors as captured main. Production Expo exports produced Hermes
bundles for iOS and Android. Both app identifiers are `sh.solus.mobile`.
Android native diff compilation and device interactions were outside this
verification.

## Public T3 Code partial import through 2026-11-29

This import uses selected fixes from public T3 Code
`219c7bed330c6bb759d9a78cb46c8d4b52c6ff2b`, prepared against Solus main
`e76b4ae7b97be92be0b08e52f40ae37771942fa9`. The full comparison base stays
at `620cf4770d992d642f822a13dc2539c2605a3500`.

- Phone and tablet Issues use the shared `useIssueList` and
  `continueIssuePage` state. A continuation failure waits for **Try again**
  (#42298). The Solus `issuePages` adapter still reads the selected host
  through `issuesList` or `issuesSearch`.
- Draft and saved thread file links reach the registered `ThreadFileScreen`
  even if a file name contains `expo-development-client` (#45403). PDF
  detection treats `#` and `?` as part of the file name (#45455).
  `readProjectFile` and `assetCreateUrl` still check the selected host and
  account. The Android image viewer uses T3's single-tap toolbar patch
  (#45191) for the shared `FilePreviewModal`.
- The draft and registered `CheckoutBranches` route use
  `usePaginatedBranches`. A new search keeps the last refs only for the
  same checkout, account, and connection (#45343). The Solus route keeps
  `chooseCheckoutBranch` and the host's `gitCheckoutBranch` checks. T3's
  `vcs.listRefs` accepts a query, limit, and cursor. Solus
  `HostApi.worktreeBranches` supplies a full branch snapshot to
  `listCheckoutRefs`, which supplies the cursor to the shared picker.
  Host-side filtering and continuation therefore remain pending.

Frozen root and mobile installs passed. Focused mobile tests passed 104
cases with each platform configuration. The shared issue pager passed eight
cases, and three focused host test files passed on SQLite. The mobile type
check reported the same 63 diagnostics as clean captured main. Production
Expo exports contain iOS and Android Hermes bundles. Both app identifiers
are `sh.solus.mobile`. Native interaction on a device was outside this check.

## Public T3 Code partial import through 2026-11-28

This import compares public main `53e2d9f168dc0de47a9853e7df33b06856021946`
with full import `620cf4770d992d642f822a13dc2539c2605a3500` over all 1,041
changed paths in `SOURCE_PATHS`. It applies selected changes to Solus main
`4344447c6b0d7d0b942d22730ec4d629a5604d61`. The full base stays at
`620cf4770d992d642f822a13dc2539c2605a3500`. The comparison includes the PR
diff import below, the separate composer punctuation fix, the ZIP and PDF
password import, and later Solus main fixes. The expanded lockfile, workspace
catalog and native patches were reviewed as part of the comparison. This
partial import needs no dependency changes.

- **Chats.** The phone Home and tablet sidebar use the shared session row.
  The import originally showed only the current provider after a handoff (#42014).
  The row now uses the earlier-provider stack from [#44794](https://github.com/pingdotgg/t3code/pull/44794).
  The Solus adapter maps the host's earlier providers into the upstream shell's
  provider instance history.
  The Solus session shell still supplies the row and its live updates. The
  Android phone undo notice sits above the New thread button (#44687).
  It uses the same list-action state as the tablet sidebar. Undo still sends
  the original scoped list action to the host. Archive restore keeps
  `listActions.unarchiveThread` and the personal `setArchived` operation.
- **Thread and draft.** The registered `ThreadRouteScreen` uses
  `ThreadDetailScreen` for phone and tablet. `FloatingWorkingControl` now
  scrolls on release, so the next tap can reach the composer (#44939).
  Completed replies have a system share action (#30661). The same `ThreadFeed`
  still uses the recorded host fork point for Fork. Work-log labels use T3's
  parser for saved and live commands, including shell guards that skip
  commands (#44797, #44828, #44904). Composer thread mentions exclude only
  the active thread on its own host (#44803). The scoped session history and
  composer admission operations continue to supply those screens. The iOS
  Live Activity centers its working glyph (#44660).
- **Attachments and files.** The composer editor and transcript both open
  `ComposerContextSheet`. Its image or PDF source stays stable until that chip
  closes or another chip opens (#44937). Draft and sent attachments still use
  the shared preview reader and the Solus asset signer. Attachment sizes and
  review line ranges use the app language (#44588, #44544). Backticked routing
  filenames retain their path and line number (#44523, #44767). The registered
  checkout file route still reads via `readProjectFile` and signs on the host.
  ZIP file previews enforce the XML size limit for uppercase names, including
  password-protected files (#44492). Inline HTML keeps its existing Solus
  WebView and uses the last measured height at wider sizes (#44639, #44674).
- **Pull requests and issues.** The PR overview and activity use
  `splitPullRequestBody` for Markdown and media. The parser reads balanced
  link destinations, uses the video tag's own source field, handles lone
  carriage returns, and keeps examples and comments out of the media gallery
  (#44620, #44658, #44726, #44798, #44821, #44887). The existing PR viewer
  and project scope still gate the signed resource. PR search preserves
  whole characters at the request limit (#44485). Issues uses T3's query
  bound and `useIssueList` on both layouts (#44608). `issuePages` reads the
  selected host through `issuesList` or `issuesSearch`, and the shared list
  retains paging and updates. Git still opens `CheckoutBranches` and `GitCommitSheet`. Their
  checkout and write checks still belong to the selected host.

Remaining route and adapter work:

- The existing branch pager, draft handoff, archive replay, workflow,
  feedback, voice, browser auth, and linked-thread gaps below still apply.
  Upstream indefinite snooze (#39122) also needs a value distinct from a
  timestamp or clear in the scoped snooze command used by `listActions`.
- `usePullRequestMediaUrl` still lacks a scoped content-type result for an
  extensionless `SOURCE_CONTROL_MEDIA_ASSET` (#44042). The imported parser
  keeps the existing GitHub recording classification. The preview needs a
  reply with the signed URL and media type for the same account, repository,
  and connection before the T3 content-type handler can classify the asset.
- `IssueRouteScreen` and `IssueCommentComposer` need `commentAudiences` in
  the Solus issue detail and an audience field in the comment write for
  Jira Service Management (#39942). Jira assignee lookup also needs a cursor
  or search input from the selected credential scope (#39944).
- T3's `HostPressureBanner` and `ThreadHostPressureIcon` need the scoped
  `subscribeServerConfig` snapshot's `hostPressure` and the subsequent
  `hostPressureUpdated` event (#44713). The active Solus Usage settings
  use `usageWatch` and `usageLimits`. `UsageAccessCard` would need a scoped
  access request per provider instance and a typed consent write (#43948).
- The upstream connection supervisor heartbeat and pairing diagnostics
  (#44784, #44764) need to map to Solus's trusted pairing and transport path.
  The T3 reconnecting row change (#25471) needs the corresponding phase
  from the Solus connection and shell, including the last saved row state.
- The native font and diff dependency work (#43840), later locale additions,
  and package and native patch updates remain pending. HTML image taps
  (#44315) need to merge with the local Solus full-screen reader and keep
  its signed media route. The primary checkout has edits in that reader.

Frozen Bun and pnpm installs passed. The focused mobile suites passed 475
cases with the iOS configuration and 411 with the Android configuration.
The shared runtime and utility suites passed 426 cases, and the host suites
passed 123 cases. Fixtures checked first and saved reads, a scope change,
a stale checkout, a refused update, and a preview close during a draft
refresh. Mobile type checking reported the same 62 errors as clean captured
main. The final Expo export produced Hermes bundles for iOS and Android.
Both production identifiers were `sh.solus.mobile`. Native interaction on
physical devices was outside this verification.

## Machine load warnings (T3 Code #45273)

The bottom notice slot of the session list shows the machine load pill when no
undo notice is up (`ThreadUndoNotice`, `HostLoadPill`). `Toast` takes the
upstream `warning` tone and the expandable details region from #45273
unchanged. Hides stay in the mobile preferences (`hostLoadDismissals`) and use
the shared rules in `@solus/client-core/host-load-notice`.

Upstream reads `hostPressure` from its server config. The Solus host sends the
load as the `load` host fact instead, so `src/solus/host-loads.ts` reads that
fact for each ready host. The pill shows one host at a time, because Solus
notices are per host. It does not list the heaviest agents or offer a force
stop, because the Solus host does not send them. See
`docs/host-load-warnings.md`.

The pill shows the readings behind each cause (maintainer request,
2026-11-30). Upstream shows only text. `Toast` takes an optional `badge`: a
short value beside the message that the message never truncates. The pill puts
the main number of the first cause there, and its expanded region lists each
reading with a bar before the explanation. Desktop and web show the same
readings (`hostLoadNotice` in `@solus/client-core/host-load-notice`).

## Pull request diff sync through 2026-11-28

This partial import compares T3 Code `38aaacd480fe4dba82d71fa7fe565cce15a7858f`
with the full import at `620cf4770d992d642f822a13dc2539c2605a3500` and the
previous partial import at `c92d75e4867add69ded93ca37616a731d907669c`.
The Changed files toolbar action follows T3's overview scroll on phone and
tablet. Solus keeps the request until the list and section are ready and
positions the section below the app bar. File rows and commit entries use
the registered native diff route. Its source is in
`src/features/pull-requests/PullRequestFileRouteScreen.tsx`.

The view and picker use T3's viewed-file filter and keep a selected file,
a file just marked viewed, or a file with a draft comment available. The
diff uses T3's file ordering. The scoped Solus host provides
the commit's changed-file count when GitHub has it. For patches withheld by
GitHub, the host supplies file stats and returns only the requested patch
when the full diff is available. The mobile client uses T3's existing
per-file loading and retry controls.

The native Viewed hit targets already match this revision. The upstream font
selection depends on the pending Text Appearance import.

The focused mobile and GitHub host tests passed. The iOS native diff harness
passed, and the production exports produced Hermes bundles for iOS and
Android. The mobile type check reported the same errors as before this
import. Device interaction was outside this verification.

## Public T3 Code partial import through 2026-11-27

This import compares public main at `c92d75e4867add69ded93ca37616a731d907669c`
with the full import at `620cf4770d992d642f822a13dc2539c2605a3500`. It applies
selected changes to Solus main at `b8d92820aed0a1b7a12f6fef3eb1aa7fa6bc9ffe`.
The comparison covers all 905 changed paths in `SOURCE_PATHS`, including the
earlier partial imports. The full import base stays at `620cf4770d992d642f822a13dc2539c2605a3500`.

- **Git.** The phone and tablet use `GitCommitSheet` from the workspace stack.
  A failed commit keeps its message and its excluded files (#43942). If an
  excluded file leaves the working tree, the toggle offers **Deselect all**
  (#44113). The Solus checkout adapter still uses `useCheckoutCommit` and
  `gitRunAction`, with its account, connection, checkout, and branch checks.
  A draft from detached HEAD already stays separate from a named branch (#43584).
- **Pull requests.** The phone and tablet list and filter routes use the shared
  query parser and list controls for typed checks and review filters (#43679).
  Label and author searches ignore case. A chosen label keeps its color as
  search results change (#43839, #43881). The Solus scope includes the project
  and the account and connection of each host. Old label suggestions and
  colors expire with that scope. `usePullRequestList` still owns paging over
  `prListProjects`. The inline-comment sheet waits for the device draft store
  to save and retries with the same comment ID (#43781). Canceling a new line
  keeps the outdated draft selected (#43906). The Code route uses the total
  from `prGetOverview` while `prGetDiff` loads more files (#43986, PR-wide
  only). The diff picker separates iOS menu sections (#43916), and comment
  snippets keep added or deleted lines that start with repeated signs (#43867).
  Attachments show decoded names (#43815). List rows use singular change counts
  when needed (#43935).
- **Markdown and files.** The conversation, checkout Markdown preview and PR
  description keep their rewrites in place when a document starts with a byte
  order mark (#43473, #43567, #43894, #43972). A preview resolves `~/` file links
  through T3's shared path resolver (#44080). The selected host still checks
  `readProjectFile` and signs authorized previews with `assetCreateUrl`.
  The shared ZIP progress helper uses the singular minute (#43874). The public
  Markdown archive replaces the older Solus archive. Long thread and GitHub
  links wrap (#43122). The archive uses T3's image-copy menu and plural rules.
  The conversation cards and HTML previews keep their existing renderer.
- **Workspace and settings.** The phone stack and the iOS tablet columns set
  status bar icons from the app theme (#44161). Home's settled list and the
  conversation subagent control use the singular label for one item (#43976,
  #44011). They still read the scoped session list and conversation projection.
  Add Environment keeps the address on one line on iOS (#43963). The shared
  pairing form still sends a pasted code or trusted discovery selection through
  `useRemoteConnections`. The Solus scheduled-task editor uses T3's fixed
  wall-time rule in `WeeklyScheduleFields` (#43610). It saves through
  `automationCreate` and `automationUpdate`. Its project selection has no
  editable source branch or checkout fields to reset (#43973).

Remaining route and adapter work:

- The active `CheckoutBranches` uses a full Solus `worktreeBranches` read.
  T3's unmounted `GitBranchesSheet` pages a typed branch query (#43719).
  `worktreeBranches` does not return a continuation cursor. Keep the
  current branch confirmation when the typed read can drive the shared pager.
- The mounted `Thread` draft still uses Solus session admission and the
  shared composer submit handler. T3's `NewTaskFlowProvider` machine switch
  (#43828), attachment-only offline draft title (#43821) and share-to-draft
  handoff use the T3 draft queue. The Solus `ThreadRouteScreen` needs the
  handoff and title behavior at its admission and outbox adapter. Its
  registered draft and sent attachment viewers still share the scoped reader.
- For #44042,
  the PR attachment renderer needs a content type for the signed resource
  from `usePullRequestMediaUrl`, or a scoped metadata read. It still selects
  image and video previews from the existing reference data.
- Issues uses the mounted `IssuesScreen` and its existing issue search and
  paging adapter. `IssueTrackerCredentialForm` in `IssueTrackerSection`
  still needs the T3 Jira credential field definitions and typed connection
  input (#38003) mapped to Solus's Atlassian connection. The existing issue
  details and comments reads still settle separately.
- Archive still routes restore through `listActions.unarchiveThread` and
  `setArchived`. T3's offline settle and snooze commands (#44035) need the
  scoped replay operation noted below. The idle socket change (#36507) needs
  to drive the Solus transport's background and reconnect state.
- Password-protected ZIP and PDF previews, EPUB captions, fonts, and GBK
  checkout text are pending. They affect `ZipArchiveView`, the PDF preview,
  `AttachmentDocumentBody`, Text Appearance, and `ThreadFileScreen`.
  They need the native assets or decoder and dependency changes as well as
  tests through the mounted routes. The GBK fallback depends on the authorized
  binary-file and signed asset contract below. LegendList, Reanimated and
  Clerk remain pending. The Workflows, linked threads, feedback, and voice
  gaps below also remain.

The frozen root and mobile installs passed. The focused mobile tests passed
720 cases in the iOS configuration and 110 in the Android configuration. After the final filter-scope fix, the affected iOS suites passed 199 cases
and the Android filter fixture passed. Seven focused host test files and
the native iOS composer tests passed. The host and route fixtures cover
cold and saved reads, a scope change, failed saves and commits, and draft
and signed attachment reads. The mobile type check reports the same 62
errors as captured main. Production Expo exports
contain Hermes bundles for both platforms and configure `sh.solus.mobile`
for each. Native layout and Android native behavior were not tested on a
device.

The unmodified T3 Markdown archive passed the frozen install, a check of
the one-image and multiple-image menu labels, 219 iOS-configured tests and
209 Android-configured tests. The production Expo exports passed for both
platforms with identity `sh.solus.mobile`.

## Public T3 Code partial import through 2026-11-26

This candidate compares public main at `d8f315a81f5f8244742d98a8aacb02a7668bcd6e`
with the full import at `620cf4770d992d642f822a13dc2539c2605a3500` and applies selected
changes to Solus main at `d78f9dcce5e3e0a455e94cb8f29d1f3ba9ded86a`. The full
comparison base stays at `620cf4770d992d642f822a13dc2539c2605a3500`. The earlier
public partial import and later fixes on Solus main are included in this
comparison. The iOS screens and project picker changes also reconcile the
earlier Solus candidate at `2739607124c1205da68f2f86766a7d98ae38c0e7`.

- **Workspace and drafts.** The mounted phone and tablet workspace stacks use the
  updated T3 screens fork and the collapsed column fix (#42490, #42593, #43148).
  Compose opens `NewTaskProject` directly when there is no project. T3's
  `newTaskDestination` reads the same Solus project filter and eligible hosts.
  Project selection opens the Solus `Thread` draft, and the first prompt follows
  `submitThreadComposerMessage` and the scoped Solus outbox. Android tablets can
  open subagents, linked sessions and previews in the inspector (#43210).
  `useOpenThreadInspector` selects the presentation. It uses the existing
  session, provider history and browser routes on the selected host.
- **Composer and media.** The shared `ThreadComposer` command menu ranks an exact
  skill above description matches and recognizes triggers after full-width spaces
  and nonbreaking spaces (#42879, #43302). Android paste restores the context of
  copied images if the clipboard returns only text (#37409). The native
  editor returns the original fragment to the shared composer. The existing
  picker, upload registry, and Solus outbox still accept the attachments.
  Mandarin Android dictation and floating dictation controls use T3's native
  and shared controllers (#41993, #42132). The keyboard patch adds Android
  state recovery and iPad window overlap (#40380, #42777). It keeps the
  Solus transcript inset behavior. Expo SDK 58 patch updates take the
  Android photo picker fix and the new share cache path (#42514, #40825).
- **Files and read-only history.** The mounted `ThreadFileScreen` and attachment
  routes keep media, CSV headings and partial-file warnings below the iPad
  navigation bar (#43352, #42928, #43320). The checkout adapter keeps
  `readProjectFile` and `assetCreateUrl` under the chosen account and host.
  ZIP previews reuse the attachment body and platform progress label.
  The shared Markdown helpers keep more file and thread links readable, and
  position math after a byte-order mark (#43094, #43284, #43285, #43194,
  #43442, #43318, #43453). Linked sessions and provider subagents show an
  earlier-page error at **Load earlier** and keep the loaded rows (#40973).
  The Solus history adapter uses its existing cursor and scope with
  `hostsLinkedSessionPage`, `sessionLineageHistory`, the cloud mirror or
  `loadSessionSubagent`. The error does not move the reader to the end.
- **Git, pull requests and issues.** `GitCommitSheet` keeps file exclusions
  after a failed commit (#43425). Its Solus adapter checks account, connection,
  checkout and branch, and clears the exclusions when `gitRunAction` reports
  a new commit. `ReviewCommentComposerSheet` shows a count for mixed diff
  lines when a range would run backwards (#42863). The mounted PR routes use
  T3's ordered diff pages, guide outline, checks labels and activity text
  (#42233, #43486, #43452, #42663, #42598). `prGetOverview`, `prChecks` and
  `prGetDiff` still supply the scoped data. `IssuesScreen` uses T3's
  `holdIssuePages` and `continueIssuePage` over `tasksSearch` or
  `tasksSidebarSnapshot`. It stops paging when no cursor remains and reads
  a singular comment count correctly (#42992, #43367).
- **Dependency and error handling.** The lockfile drops the unvendored
  `infra/relay` import that retained obsolete Expo patch hashes. The crash
  preview keeps an emoji whole at the text limit (#43260). Solus keeps its
  production identity, entry point, native discovery module and Markdown fork.

Remaining route and adapter work:

- Workflows needs `workflows.subscribe`, `workflows.get`, and run actions for
  `WorkflowsScreen` and `WorkflowRunRouteScreen`. Solus's scheduled-task
  operations do not supply workflow runs, steps, and answers. `FeedbackRequestCard`
  needs the `feedback_request` turn item and `agentFeedback.answerRequest` with
  its permission and consent fields.
- The full T3 linked-thread subscription still needs a Solus translation for
  `peerLinks.subscribeThread`, `peerLinks.threadHistoryPage`, and
  `peerLinks.threadItem`. The current sheet can retry a Solus page. The
  upstream side-chat submit command has no Solus operation.
- `ThreadFileScreen` needs the T3 legacy text fallback at the typed file read.
  Solus `readProjectFile` returns a permitted `kind: "binary"` record.
  T3 expects `ProjectReadFileError.failure === "binary_file"` and a signed
  `AssetResource` for `attachmentTextAtom`. The existing Solus asset API
  requires its own scope and lease. The checkout preview still uses its
  existing read and page controls.
- The active `VoiceModelSettings` uses `voiceModelStatus` and
  `voiceModelRetry` for one host model. T3's `VoiceModelSection` needs a
  model catalog and model-specific download and cancel calls. Its progress
  change is not a Solus voice settings change.
- T3's issue detail refresh assumes the comments preview travels with the
  detail result (#43410). The Solus issue adapter still reads the detail and
  `tasksSearchComments` separately. T3's withheld-patch classification
  (#43497) needs the Solus `prGetDiff` response to distinguish a missing
  zero-count patch from an empty file diff.
- The share handoff to an open draft (#42597) starts in
  `IncomingShareProvider` and is consumed by T3's `NewTaskDraftScreen`.
  The mounted Solus draft uses the `Thread` route and its own admission
  controller. That route still needs to consume the shared handoff. The
  T3 Stop check (#42918) reads a `run_interrupt_request` projection item.
  The active Solus composer in `use-thread-screen-data.tsx` gets steer
  availability from the Solus session status and needs an equivalent
  pending-stop signal. Offline settle and snooze (#24917) need a
  scoped replay operation for the Solus list actions. The Archive screen
  continues to call the selected host through `setArchived`.
- The T3 Markdown tarball update and its link wrapping and checkbox indexing
  changes were pending at this import. LegendList, Reanimated, Clerk, and the
  wider T3 session-open changes also remain pending.

The frozen root and mobile installs passed. The focused mobile suites passed
439 tests with the default iOS configuration and 43 with the Android
configuration. The shared workspace suites passed 340 tests, and 13 host test
files passed on SQLite. The fixtures include saved and first reads, stale pages
after a scope change, signed media, a failed commit, and a failed or interrupted
history read. The native iOS composer checks passed. Production Expo exports
contained Hermes bundles for both platforms and configured `sh.solus.mobile`
for both. The mobile type check reports the same 63 errors as captured main.
The run used route and host fixtures for verification. It did not run Android
native tests or exercise native layouts on a device.

## Public T3 Code partial import through 2026-11-24

This import compares public T3 Code main at `a7a6126a7d9b364c0fbef3f7fe1a087c4b004393` with the last full import at `620cf4770d992d642f822a13dc2539c2605a3500`. The full comparison base stays at `620cf4770d992d642f822a13dc2539c2605a3500`. The fork revision records the earlier fork import. The composer path fixes and Live Activity fixes already listed here were reconciled with the public changes.

This import includes file-backed composer photos, the iOS paste preparation and original image formats, media actions on each image page, Android language refresh, the Favorites only model filter, session ordering with disconnected hosts, swipe label spacing, the larger Viewed control in PR diffs, and limits on which links can open in previews. The Solus adapters keep signed resources and the trusted host registry. A manual pairing code uses the shown address. The review sheet passes the revision the user reviewed to the Solus host. This import kept the Solus conversation cards, collapsed tool calls, and changed-files summaries.

Pending upstream work includes Workflows and the T3 agent feedback screens, the T3 linked-thread paging presentation, and model changes for queued messages. Those paths need the corresponding Solus host operations or adapter behavior. The import keeps the Solus thread route and live checkout confirmation. It takes the Unicode branch label change from the Git menu.

The frozen dependency install, focused mobile tests, native iOS composer tests, and production Expo exports for iOS and Android passed. Both app identifiers were `sh.solus.mobile`. The broad mobile suite, mobile type check, and two host test files still report failures that also occur on the clean Solus revision used for this import.

The model picker sheet, its catalog filter, and its iOS and Android rows match T3 Code revision `9b7f5eb4479c5287340a863407ad083e2fdbeb7a`. The Solus adapter gives the sheet the host's model groups. The default list hides legacy models unless they are selected or favorited. Search and the Show legacy models filter can include them. The picker reads the selected host’s reasoning and Fast Mode options and saves catalog preferences on the project’s provider instance. The scheduled-task picker uses the same host catalog.

The model picker, the provider switch of a thread, and the scheduled-task picker show each provider that the selected host registers (approved by the maintainer). They use the rules that desktop and web use, from `@solus/client-core/model-picker-agents`. `isModelPickerAgentVisible` hides only Replay in a release build. `automationAgents` keeps only the providers in `SESSION_AGENT_IDS`. Mobile keeps no list of providers, so a new provider, such as Google Antigravity, shows without a mobile change.

The mobile New session project selection and draft headings follow T3 Code revision `dd19bce823d833b5612fd74851d50047e65347fa`. Project picker rows use the upstream icon component and thumbnail cache. The selected Solus host supplies the signed favicon URL.

Saved sessions expose their messages and visible turns to T3's thread detail selectors. The open screen and stream haptics read the same account-scoped conversation. The host signs checkout downloads and returns image dimensions when available. A Markdown image keeps its first frame while the URL loads. Quoting a reply in a saved thread focuses that thread’s editor. The quote action keeps the same identity when the native composer replaces its handle, so that change does not invalidate transcript rows. The Solus session adapter keeps the detail reference, display state, and queued-message edit action stable across unrelated updates. The list reuses its grouped rows while its feed and grouping inputs stay the same. The compact list reuses its measured viewport at the same window size. Inline HTML reserves its frame immediately and starts its WebView after the list reaches its initial scroll position. The full-text reader accepts downloads up to 8 MiB. For larger text files the host locates the cited line and returns the page that contains it.

Markdown images in lists use T3's native renderer. If the host confirms a file is missing, the Solus image resolver supplies an empty image payload so the native renderer shows its failure placeholder and the image's alt text. The resolver still retries connection failures when the source resolver changes.

The thread header reads the checkout summary. Opening Git loads the detailed status. Files and Git use the adaptive workspace inspector. The host reports provider switching and side-chat command support to the composer. The current Solus host has no side-chat command handler.

The Solus thread route shows a small activity indicator and muted text while a session opens. The back or close control remains available during the wait.

The home session rows and tablet sidebar use the T3 Code row styles and swipe controls checked at `dd19bce823d833b5612fd74851d50047e65347fa`. The row reads its project icon, provider, and read state from the Solus host. The Solus adapter reads execution status from the runner’s saved session record and applies newer revisions from host events.

The shared mobile search scorer and its tests include T3 Code pull request [#37700](https://github.com/pingdotgg/t3code/pull/37700). The home list, tablet sidebar, and command palette use this scorer for exact phrase matching and highlighting.

The conversation shows **Completed | Reopen** in T3 Code's floating control above the composer. Solus moves this state from the imported transcript row to match its mobile layout. The control reads the same session state as the home list and tablet sidebar. **Reopen** updates the session on its Solus host.

The Solus thread screen uses the T3 Code composer reset from `a09738fb435120d08707db0142ca55b3b7b5c7ec`. The iOS and Android transcripts use T3 Code's keyboard-aware list from revision `a7a6126a7d9b364c0fbef3f7fe1a087c4b004393`. On iOS the list registers its scroll view with the screen controller and receives the initial composer inset when it mounts. On iOS a follow-up sent with the keyboard open closes the keyboard after the list has laid out the new prompt row, within twelve frames. T3 keeps the list lifted while the keyboard closes and glides to the end when JavaScript receives the hide event. Solus does more work on the JavaScript thread after a send, so that event arrives late and the list snapped after a gap. A list at the end now follows the closing keyboard down on the UI thread. A list scrolled away from the end glides to the end while the keyboard closes, through the list's combined scroll-and-close operation (`scrollMessageToEnd` with `closeKeyboard`). T3 waits until the keyboard has closed before the glide, which shows the new prompt late. The composer reports its height through JavaScript layout events, so after a send its collapsed height also arrives late. The thread screen eases a smaller composer height into the list's end inset over 200 ms, so the list glides down instead of snapping. A taller composer applies at once. Reduce Motion applies both at once. The draft shows the first prompt when the controller accepts it, including while its attachments save. On iOS the first prompt of a new session takes no anchor and skips the glide. T3 opens a new thread screen for it, so it shows at the end of the list. Solus keeps the draft screen, and an anchor taken before the prompt row exists hid that row until the host's row arrived. A sent screenshot keeps its composer image dimensions through delivery. If sent before its preview loads, it keeps a 4:3 frame. Reduced Motion makes the scroll immediate. The transcript appears as soon as the list can paint the first prompt. The draft heading uses the collapsed composer height for its position. Its scroll area ends at the measured top of the composer as the keyboard or attachments change its position.

The opening transcript uses the draft composer's live keyboard offset. As in T3, the first prompt slides the keyboard down with its normal animation, and the prompt can appear while the keyboard closes.

Project drafts and sessions use the T3 thread header and Git menu. Files reads the active checkout through the selected Solus host. The Git menu uses host repository status, Git actions, and session diffs. Terminal has no mobile integration.

Uploaded documents open in the T3 attachment reader from both drafts and sent messages. The Git overview, branch form, and commit form use the selected checkout on the Solus host. The thread uses T3 approval and proposed-plan cards for Solus requests. Scheduled-task creation and editing share the T3 editor layout and host, project, model, date, time, and repeat controls. The host supplies the schedule types, permissions, and save commands.

Session loading was compared with T3 Code revision `0591d32888dbd2f2f25915c245e6f1fe93dc4755`. T3 screens consume session rows and per-thread updates from the Solus stores. Mobile can show an authorized first page before session details arrive, reuse confirmed history blocks, and resume a retained live turn from its last event. See [Session open performance](../../docs/plans/session-open-performance.md#native-session-loading-and-reconnect) for the measurements and their scope.

The home list and tablet sidebar use one `sessionDirectoryOpen` request per connected host on startup. It returns the first 32 sessions, extra pinned records, folders, projects, attention state, and automation names. The host applies the caller's access rules to each read. The native directory keeps the opening metadata with the session rows in the scoped device cache. Later pages and recent history load separately. Older hosts use the individual reads.

Session list and open speed (approved by the maintainer). These changes are below T3's screens; T3's list, row, and thread components are unchanged except for one press handler.

- **First-frame list.** T3 shows its saved shell snapshot when its environment list is read. Solus reads its hosts and its account from the keychain first, so the saved list showed only after `solus.load()`. Each start now saves its account scope and its host ids in device storage (`solus.mobile.lastSessionList`). The next start restores the saved directory of those hosts at once, with that scope (`SolusApp.presumeLastSessionList`, `ThreadDirectory.restore` with a presumed host). When `load` finds another scope, every list read in the old scope is forgotten and its reads end, as at an account switch. A presumed host that the registry knows as another installation, or still does not list after the host list and the directory answered, loses its rows. The start also reads the key index of each host's device cache once (`OfflineCache.readResponseKeys`), so the open knows if a saved page exists.
- **Device cache.** T3 keeps its shell and thread copies in `client_cache` of `src/persistence/mobile-database.ts`. Solus keeps the session directory and history pages in its bounded `OfflineCache` table. A move to `client_cache` is not a small change: that database is an Effect service, it has no read of the keys without their payloads, and only its pull request kind is bounded.
- **Prefetch.** T3 reads a thread when it opens. When a host's list loads on a ready connection, Solus reads the first history page of each row of the list, top down, in batches of eight, and saves it (`HistoryPrefetch`). The next batch starts when every read of the batch has ended. The device cache keeps 256 records and 32 MB for each host and removes the oldest writes first, so a warm stops after 128 rows or 16 MB of pages: later pages never push out the pages at the top. It skips a row whose saved page was written after its last activity, a session of 16 MiB or more, and the background. A new warm, a scope change, or a new connection stops it, and a page read in an old scope or on an old connection is not kept. A press on a row (`onPressIn` of `ThreadListV2Row`, for the phone list and the tablet sidebar) starts the same read for that session. The read uses the request of an open with a saved page (ten turns, the same history options), and an open takes a read that is under way as its saved page.
- **Open timing.** A build made with `EXPO_PUBLIC_SOLUS_OPEN_TRACE=1` writes one `[session-open]` line for each open: the press to the first painted rows, with the disk read, the prefetch wait, the network wait, the model build, and the render.

Session shell (approved by the maintainer, [phase 3 of the mobile session shell plan](../../docs/plans/mobile-session-shell.md)). A host with the `sessionShell` capability gives the home list and the tablet sidebar one shell, as T3's `client-runtime/src/state/shell.ts` does. T3's screens and its release rule are unchanged.

- **Kept from T3.** The status model (`empty`, `cached`, `synchronizing`, `live`), the cursor protocol (a snapshot, the changes after a cursor, a refusal that asks for a snapshot), a new open on a gap or a new server session, a save only when the sequence moves forward, and T3's device table `client_cache` (kind `shell`) through `MobileDatabase`. `stepSteadyShells` gets the shell's own status, sequence, and generation (`navigation-threads.ts`).
- **Different from T3.** The driver is `SessionShells` in `solus-core/features/threads/session-shell.ts`, not T3's `EnvironmentShellState` and `applyShellStreamEvents`: those are typed to T3's row, which has no place for the Solus facts of a row (automation name, project, agent activity, attention). The driver keeps the Solus rows (`SessionShellRow`) and applies a keyed replace. A `row.activity` change sets only the agent activity of a row the phone holds: the host sends it for a tool step, which changes nothing else on the row, so the host reads no record for it. It gives each change to `ThreadDirectory` (`receiveShell`), so cloud-only rows, one row for a session on two hosts, shared-with-you arrivals, search results, child sessions, and point reads keep their path, and to `ThreadListState` (`receiveShell`) for pins, attention, and agent activity. Row actions keep their quick local change through the host's events. `session-list.ts` projects the rows to T3 rows, and `hostAway` stays on the phone.
- **Storage.** `apps/mobile/src/solus/session-shell-store.ts` runs `MobileDatabase.loadCache` and `saveCache` on T3's mobile runtime (`src/lib/runtime.ts`). The key is `solus-session-shell:v1:<account scope>`, so it does not meet T3's own `snapshot` record, and a record of one account scope never fills another. The record also names its scope, and the driver drops a read or a save of a scope that changed. A forgotten host loses its `shell` records.
- **Start.** `ThreadDirectory.restore` reads the saved shell first, with the saved account scope, then the older directory copy. The launch splash counts that read (`shellCachesRead`). Rows that a start restores hold the splash until Home's list has laid them out, also when the read ends before Home mounts. The splash fades out in 300 ms instead of T3's cut; Reduce Motion keeps the cut.
- **Choice of path.** `runtime.ts` follows the shell when the host's capabilities name `sessionShell` (`readsSessionShell`); on a connection that has not read its capabilities, it waits for them once. Other hosts keep `sessionDirectoryOpen` and the record reads. Phase 4 removes those reads.

List changes for an offline host (approved by the maintainer). Solus completes sessions without a confirmation toast. Users can reopen sessions from the Settled list. When a session's host is offline, `ThreadListState` keeps a complete, reopen, archive, or restore in a queue on the phone (`SessionListOutbox` in `@solus/client-core/session-list-outbox`), the same queue that desktop and web use. The row moves at once, a saved shell read at start shows the change, and the change goes to the host when its connection is ready again. A change and its reversal cancel each other. Forgetting a host or changing the account removes its queue.

For saved transcripts, the host supplies HTML fence positions and dimensions. The phone uses T3's frame sizing and reserves the frame before the WebView loads. A reply without a measurement gets a scrollable 320-point preview. Solus still supplies the inline document and its full-screen reader. Uploaded transcript photos use T3's attachment image row and gallery. The selected host signs their URLs for the source session. A slow disk cache can supply an early preview while the first host page is in flight.

Saved artifacts (`render_artifact`, and `update_work` on an artifact work) use T3's `html-render` row. Each version has the attachment id `artifact:<workId>:<contentVersion>`. The host measures the version when it is saved and sends its frame on the live event and the history receipt. The selected host signs the page of that version in the caller's account scope and serves it in a sandbox. The conversation adapter gives each version to T3's feed builder as a finished `html_render` call, so the row, its size, and its reader are upstream. The phone has no artifact group card, folded earlier version, or works history record on open, because T3 has none. See [Mobile artifact pages](../../docs/plans/mobile-artifact-pages.md).

Frame heights and reply picture sizes (approved by the maintainer). T3 keeps a measured WebView height only on the phone, so the next open at the same width starts from the host's nearest stored width. `src/solus/frame-height-report.ts` sends the content height of an inline HTML fence or a saved artifact version to the host with `artifactFrameHeightReport`, once for each width, one second after the height stops changing, and only when the host has no height within 1 point at that width. `HtmlRenderWebView` reads the width of its frame for this report. T3's frame sizing does not change. A history page with reply layout carries `replyImageSizes`, the pixel sizes of local pictures that the host read. The feed keeps them on the assistant message, `MarkdownReplyImageSizesContext` gives them to its pictures, and a Markdown picture uses that size, or the size in the first bytes of a base64 `data:` picture, for its first frame (`replyImageSize`). The frame does not change after the picture loads, as in T3. A remote picture keeps T3's 16:9 placeholder.

The Files routes for drafts and sessions open the same T3 tree and preview screens. The tablet file navigator uses the same file queries. The Solus adapter in `src/solus/checkout-files.ts` supplies directory entries, indexed search results, file contents, and signed preview URLs for the selected host and account.
Solus reads large checkout text files as read-only source pages through the same
file permission and account scope. The user can copy one page at a time. The
sidebar project menu opens the existing Add project screen. A new draft uses
the sidebar project filter and prefers the viewed host if it has a usable
checkout of that project.

Image and video file links in a session use the same Solus host and file access rules as the Files preview. The Solus adapter requests a fresh signed URL from that host when T3 opens the native preview.

The thread route owns the screen host, header, draft layout, and inspector. Saved sessions use T3's content presentation, delayed sync subtitle, and inspector fallback. A saved page stays readable during a reconnect. An access refusal hides its rows. A session from the phone cache opens through the same account-scoped watch as a session from the list. After the selected host's phone cache has been read, a direct link outside the list uses the scoped session record query. The fallback can retry that query or reconnect the host. `useThreadScreenData` supplies session state, supported actions, and Solus-specific conversation cards. The new-task and thread routes share the first-prompt transition after the local outbox saves the prompt.

The async question card follows T3 Code revision `6d4375aaf88c2dedbee7d056e9afe54396387440` for dismissal, the native attachment picker, and image paste. The answer field of every standard question, async or one that a Claude or Codex turn waits on, shows the picker as a paperclip beside the text. An MCP form takes no files. Solus uses the mounted session and its host for the answer. Each question keeps its own attachment draft on the device. On Submit, Solus uploads the files to the session host and adds their host paths to the matching answers. Dismiss without answering sends the host's empty answer. It can close the question after its turn ends.

The composer follows T3's Stop and follow-up dispatch rules. A draft has no Stop control. After submission, the Solus adapter enables Stop when the host reports an active turn or cancellable setup. T3 chooses between queue and steer at send time. The Solus outbox saves the prompt and the host admits it to the session. The local outbox can show a busy state while the host has yet to take the prompt.

The active thread route uses T3's pending-message feed for a plain-text first prompt or an idle follow-up. The composer and the host use the same message ID. T3 shows the pending row while the loaded transcript keeps its row order. Host events or the result of delivery move the row into the transcript. The route and the upstream composer share draft clearing and recovery after a failed local save. Mobile keeps one Solus outbox record for host delivery, including task context, retries and host refusals. New records carry the account and organization scope. A record from an earlier app version acquires that scope on its first replay.

The active phone and tablet chat routes share T3's composer input state and submit actions. Both composers select the current draft when an edit arrives, lock queued edits during save, check the draft again after an approval, and restore a follow-up when its local save fails. A first prompt opens the thread after local save. The Solus outbox adapter translates the T3 message ID, context, and dispatch mode for the conversation controller. The controller owns host uploads, durable delivery, and reconnect retries. A reply from an earlier account cannot clear or restore the current draft.

Session navigation now uses the T3 opening hold and queued-creation check. The selected Solus host supplies one account-scoped read and watch to that hold and the screen. Home uses T3's visibility subscription. Home, the tablet sidebar, and arrangement controls share the result of T3's multi-environment shell release rules. The only change to the upstream release algorithm is its TypeScript snapshot type parameter.

Chats restores the saved session list when the same host reconnects. If the list is empty, the Solus records adapter gives T3's list the newest 32 sessions as soon as the host returns its first activity-ordered page. The adapter reads the remaining pages in the background. For older hosts that cannot sort by activity, it reads and sorts the complete list before showing rows.

On a connected cache miss, the phone waits for the first history page before mounting the conversation screen and composer. T3's list mounts its visible cells in a native column at the bottom of the first viewport. The column follows the native scroll offset and reserves the composer inset. After measurement the same cells use their virtual list positions. Opening at a specific message keeps T3's normal scroll positioning. On the first open of a saved session, the phone sends one request (`openSession`): the Solus host returns the page and the session description together and joins a settled session's watch for this client. With a saved page, the phone paints the saved page at once and sends the block hashes of that page in the same request, so an unchanged page costs little. Older hosts use the separate description and watch operations.

Mobile asks the session host or cloud mirror for T3 message and tool bodies on the first page and each older page. The adapter supplies row identity, timestamps, attachments, and Solus actions. Live events and older hosts use the same tool conversion on the phone. Solus cards enter at their row position. T3's `buildThreadFeed` handles history and streamed row updates with the same restart cache. It resolves tool labels, work entries and disclosure details on first use, so grouping a saved page can skip that work for hidden rows. Media URLs, tool details, host permissions, and the host replay cursor remain Solus operations. Earlier pages use T3's history metadata and retry state. When the device knows its cache has no page for a saved session, it requests five turns on selection. When the first page fills the viewport, the list starts loading the rest of the ten-turn window on the first scroll. A short page fills after the list lands. On iOS, a session of at least 16 MiB starts with two turns when the phone knows whether it has a saved page. A wider page already on disk can open at its saved size, up to ten turns. The adapter can request the first older page while the host checks the saved page. It discards that read if the saved page changed. Once T3's list reaches its opening position, the adapter adds up to eight older turns in two-turn pages. It waits for a frame between pages and lets a drag or momentum scroll finish before inserting a page. “Load earlier activity” can request another twenty turns. On a reopen, the phone sends the block hashes of its saved page in the opening request. For an unchanged settled session, the host confirms the rows and joins the live watch in one response. The revision covers the projected rows in order, the older cursor, and turn diffs. Active sessions retain the separate replay and watch path. A retained session uses its existing watch.

Project and thread lookups use T3's entity selectors on a snapshot for each paired host. Single live turn-item and message updates use T3's projection reducer. An inherited row, a group of changes, or a page boundary gets a fresh projection from the ordered feed. Solus still owns the replay cursor and interactive cards.

Hosts can return composer file paths separately from prompt text on a saved history page. Live events and older pages use the same composer format. Hosts with the checkout status capability return T3's Git status fields in one read. File previews identify directories after the host checks the path scope. Older hosts retain the previous reads.

Older search matches and citations use the T3 jump and gap controls from
[#46285](https://github.com/pingdotgg/t3code/pull/46285). The Solus adapter
supplies message matches from the selected host's session index. A jump reads
a bounded window on the session host or cloud mirror. The latest rows stay
in the feed and receive live updates. **Load skipped activity** requests the
next page in the gap. An older host can still serve the jump through ordinary
history pages.

Chat uses the provider startup behavior from T3 Code PR #41928. Solus supplies
the active provider and startup step through the session event stream. Claude
receives Solus MCP servers as query options and can report its first API request.
Codex reports thread resume and pre-turn MCP startup.

Mobile follows [T3 Code PR #41317](https://github.com/pingdotgg/t3code/pull/41317)
for turn diffs. Open **Review changes** from the thread's Git menu to see a
turn's diff. The mobile Chat settings can set the shared preferences for
changed-files summaries on desktop and web.

Solus background command notices mark the start of a turn in the T3 feed. Live notices use the host's origin tag. Saved history uses the same text parser as desktop and web. The compact row opens to show the command and the available output in the thread and in read-only history.

T3's background work line names each task from the kind and description that the Solus host sends. With the Chat setting "Hide background row for servers" on, the line stays out when the only work still running is servers that the thread's agent started. The Running servers sheet shows and stops them (`docs/background-work.md`).

Successful workspace image reads use T3's viewed-image row. The Solus adapter supplies the file path, and the Solus host signs the preview URL.

The archive, project picker, source control screens, settings queries, and preview selection were compared with revision `0591d32888dbd2f2f25915c245e6f1fe93dc4755`. The archive uses T3's multi-host snapshot aggregation. Folder browsing, pull requests, issues, and host settings reuse T3's query state, stale-on-mount refresh, and unchanged-result sharing. PR and issue edits use its per-environment command scheduler. Solus supplies the host operations and scopes each read by account, organization, and host connection.

The device and browser viewers share their selection and presentation helpers with the T3 features. Browser selection first considers pages used by the active Solus session. Solus owns device control leases, stream URLs, and host sign-in. Archive tag hiding and PR actions require corresponding host capabilities.

Loopback browser pages stream from the selected Solus host. Its Host settings screen shows **Preview tunnel** when the host supports that setting. This control governs desktop port forwarding and shows the selected host’s policy lock.

Streamed browser select menus use the choice sheet from [T3 Code #31561](https://github.com/pingdotgg/t3code/pull/31561). The Solus adapter receives the choices through the existing browser interaction RPC. The host withdraws the offer through the browser page feed. The browser screen and loopback preview use the same sheet. The floating preview is view-only.

HTTP Basic Auth uses the native credential fields from [T3 Code #35046](https://github.com/pingdotgg/t3code/pull/35046)
in the existing Solus browser request card. The selected host sends the challenge through the
page feed and receives the reply through a typed host RPC. The browser screen and loopback
preview can answer. The floating preview stays view-only.

Browser popups (`docs/plans/browser-popups.md`). Approved difference (2026-12-01): the
browser screen follows a popup page that the shown page opens, and returns to its opener
when the popup closes (`followOpenedPage` in `src/solus/browser/browserPages.ts`). The same
function follows a page that a link on the shown page opens in a new tab (2026-12-09).

Approved difference (maintainer, 2026-12-10): a person can watch the browser page of
another person when they can read the session that opened it. The host decides. The
browser screen and the loopback preview then show the sentence from
`browserWatchNotice` in the status row, and they send no input. The browser screen hides
the tab menu. T3 has no page of another person.

The session header opens the Solus Running servers sheet. Its 55% sheet height,
native header action, and scroll insets follow the T3 linked pull requests sheet in the saved fork
revision `c64d1f0ab74698d6d03006cf255e995cb0159176`. The sheet uses the shared
Solus server controller for the run host and opens endpoints in Browser preview.
The empty state opens Server URLs for the selected session folder.
The sheet uses T3's provider icon for the launch provider reported by the host.

New-session and scheduled-task branch pickers use T3's branch paging hook. Their shared read uses Solus Git status and branch refs. Searching and paging reuse the checkout's answer. The host identifies a remote-only branch by its branch name and does not supply a remote tracking ref.

The active thread and draft routes share T3's project and host controls for short viewports. Solus supplies the project and host choices and adds its workspace controls. The draft, Git header, and branch sheets read the T3 branch and status types through one adapter in `src/solus/checkout-git-queries.ts`. The adapter reads the selected host's checkout and subscribes to its checkout changes. It scopes reads by account, host connection, and folder. The branch can appear before the worktree scan and pull request lookup finish. Git mutations still use Solus's session or session-folder context and checkout confirmation.

The active composer uses T3 Code’s photo library and native image paste preparation at revision `a14352667e7e111ee31c5a0e7b15817e9e71a3e7` (compared with the full import `620cf4770d992d642f822a13dc2539c2605a3500`). This includes file-backed photos (#9727) and paste format detection and content digests (#41101). The Solus adapter gives the prepared files to the selected host’s upload controller. The adapter moves prepared media into the app cache for that controller and drops late results when the draft or host scope changes. The photo library shows its local image as soon as the picker returns it, in the same preparation tile that native paste uses. Local image and video tiles use T3's thumbnail components during upload. The picker can download original media on iOS. The Solus composer uses T3's upload registry with three transfers per host, progress, and cancellation of a removed in-flight transfer. The controller keeps the order of a selection and lets a submitted prompt wait for its files. The Solus host returns a signed URL and a conversation file path. Hosts that accept image references receive uploaded photos by reference. Older hosts still receive inline images. The active composer keeps Solus media limits and prompt admission. Failed uploads stay in the composer and use T3's Retry control. With a host that supports pending streams, the composer verifies a lost upload response, keeps the file before it sends a prompt, and discards staged bytes when the person removes the attachment. The host expires abandoned stages and only a kept file enters the conversation. The inline path for older hosts and files without a streaming path retains the existing host storage behavior.

During image paste, the composer keeps T3’s preparation indicator in place. On iOS the native editor sends the reserved slot count with the prepared files so the row stays mounted until the local preview takes its place. A host upload can continue while the preview is visible. A draft image tile shows the same spinner until its image loads (`onLoadEnd` in `ComposerAttachmentStrip.tsx`). An image that already loaded (`loadedDraftImage` in `sentImageHandoff.ts`) shows no spinner when its tile mounts again, for example when the composer switches between its full and compact rows. On iOS, T3 delays the attachment row's fade-in until the card finishes expanding. Solus keeps that delay only for rows that open with the card (`OpenComposerAttachments` in `ThreadComposer.tsx`). A row added to the open card, as by a paste, fades in at once, so the composer does not show an empty row first. A pasted image's placeholder shows the file the native editor wrote, before the attachment joins the draft. While a draft tile's image loads or uploads, the tile shows the image under a dimmed layer with the upload percentage (`TileProgress` in `ComposerAttachmentStrip.tsx`); the layer fades out when the attachment is ready. T3 shows an empty spinner tile and an "Uploading…" pill. A failed upload keeps T3's Retry pill. T3 shows an empty tile for those frames, and after a paste that empty tile replaces the spinner, so the composer flickered.

The mobile file picker and native image paste use T3's JPEG renderer for HEIC
photos. If the transcript recorded a converted upload as a file, mobile,
desktop, and web can show the stored JPEG from the signed host URL.

The mobile PR review uses T3's Viewed controls and optimistic state. Solus supplies the viewer's file marks and checks that the selected repository and displayed PR head are current before a write. The PR list sends T3's filters to the Solus GitHub search and applies host lifecycle and edit replies to the loaded pages with T3's list patcher. The detail and actions keep Solus's repository and head checks. Mobile Issues uses T3's multi-host merge, list pager, and comment pager. The Solus adapter creates stable per-scope continuation cursors from one authorized `tasksSearch` or `tasksSidebarSnapshot` result. A continuation reuses that snapshot while it is current.

The mobile notification and Live Activity presentation follows T3 Code revision `84a0c0516f53bfa3d0a9d64985f21083d757d93d`, including the expired Dynamic Island count fix. Solus supplies account-scoped attention snapshots and uses its own ActivityKit relay for linked hosts. Android uses T3’s native ongoing notification with the Solus session feed while the phone is connected. The Solus sign-in and host list own the data path. See [mobile delivery](../../docs/notifications.md#mobile-delivery).

The T3 pull request and issue sheets use the selected host for edits, labels, reviewers, assignees, and review submission. A review names the head revision shown in the diff. Session review uses T3’s file list, line selection, and comment composer for working-tree, session, and turn diffs. The draft host and branch pickers use the Solus host list and checkout. A Solus session has one working directory, so a draft offers one folder at a time. A session can work in more folders than its working directory: the session folders that its project and its attached folders give (see the last sections).

Mobile keeps T3's review draft file on the device. Solus scopes it by account and host. The PR Activity author rows already expose native headings for reviews, comments, and discussions, as in T3 Code PR #39648.

The native PR merge controls use Solus host RPCs for stack membership, immediate merge, and auto-merge. The selected host checks permissions and the heads that the confirmation showed. GitHub reports stack auto-merge on the layer where it was turned on. The T3 workflow approval control also uses Solus host calls. The host supplies the waiting runs, and the confirmation sends the head commit shown to the user. This follows T3 Code PR #26561 for same-repository and fork pull requests.

The session review picker follows T3's Changes and Uncommitted choices. The Solus host supplies both comparisons and uses its own target branch selection. The picker also offers Session for the session's accumulated changes.

The mobile Issues list can open a pasted issue URL in the T3 issue screen. The selected Solus host resolves the address and supplies the read-only issue details. The Issues list keeps its existing sources.

The mobile issue screen uses the T3 State menu for GitHub planning statuses.
The Solus host supplies the status names, checks the viewer's permission and
accepts the status ID through the task move operation. The Issues list can
filter loaded rows by planning status. Issue comment author rows already use
the T3 heading role on iOS and Android.

Solus uses GitHub Octicons for issue and pull request navigation and status icons. The native iOS PNGs and Android drawables match the shared SVG paths in `packages/client-core/src/github-octicons.ts`.

Mobile hides the Usage tab on phones and tablets. The Usage command still opens provider usage limits and uses a pulse icon to match desktop and web Insights. Scheduled tasks and messages from automations use a connected-step icon.

The home list and tablet sidebar use the row metadata layout checked at T3 Code revision `ddaba13471790c4bc0f8c0f9bb6aafb3e77b27be`. An active row shows the host or runtime error next to the PR and provider badges. The Solus host supplies outstanding questions and completions on connect. A session record supplies its Git links. A later host event updates the badge. A single badge opens the PR and a group opens the linked PR sheet.

Saved sessions use Archive and Unarchive in both the phone list and the tablet sidebar. Archiving changes only the current person’s list. The host keeps the session, its history, and other people’s access. The upstream Delete action is omitted for saved sessions.

Solus keeps pinned sessions at the top of the phone list and tablet sidebar after completion. Each pin uses one line with the title and pin mark. Active pins can also show status and linked PR badges on that line. Archive clears the pin.

Hosts advertise support for personal session order and the shared auto-settle setting. The list uses T3’s move planner and writes each rank to its owning host. Guest sharing uses a Solus viewer link with a 24-hour lifetime for newly created links. A linked session reads from its paired host or from the signed-in organization’s transcript mirror. The terminal has no Solus host operation.

The thread header shows the Files action when the session has a working directory and the host permits file access.

The queue sheet and T3 pending feed rows read the same Solus queue snapshot and start edits through T3's queued-edit store. T3 handles attachment-only draft text and recovery when a run leaves the queue. Solus preserves host file references and submits the opened revision with an edit.

Standard tool approvals use T3's approval card and feedback action. Solus maps each decision back to the original host option ID. Provider-specific choices keep their original buttons. Typing during an approval can send denial feedback only when the provider accepts it. Secret and Add machine requests keep their own host operations.

The Agents sheet and its route match T3 Code revision `2fe7febc8d73dda7dcc912e8cca3cd65660a0c9d`. Solus uses live and saved provider results to show the final state and elapsed time when a completion time is available. The row preview skips the provider’s hand-back instructions. A provider-native agent opens T3’s read-only transcript list from the Agents sheet. The execution host resolves the provider call in its parent session and supplies each history page.

The mobile PR list, detail, activity, diff pages, change breakdown, and review guide use T3’s persisted query lifecycle. A saved query can show its answer while the host reconnects or refreshes it. Solus stores each answer in the phone’s bounded PR cache under the account, organization, host, and query input. Removing a host clears its saved answers. The live list still reads the host’s projects, PRs, and provider viewer.

Solus replaces the working and waiting icons of T3's session rows with state marks: animated dot marks for live work and still line glyphs for the states that need the person (`docs/plans/session-state-marks.md`). Keep them when an upstream update changes the row's status indicator.

Phone and tablet use T3 Code's **Fork from this response** button and its **Forked from conversation** row, checked at `9f24cac6d42f99e92569b7cbd97ec07932f232d8`. The Solus host supplies the completed Codex or Claude Code response, saves the new session, and reads its history through that response. The first prompt uses the source provider on that host.

The repositories section of the project overview (`ProjectRepositoriesSection`) matches T3 Code pull request 35925. In T3 Code, a project keeps a list of tracked folders, and it covers the repositories found inside them. In Solus, T3's `project` is one folder or one repository on one host (`FolderEntry`). A Solus project (`Project`) is a named set of one or more folders on one or more hosts (`docs/plans/projects.md`). Where both ids are in one object, the Solus one is `solusProjectId`. A folder that is not a repository and that holds two or more repositories is a container. The section shows the folders of one project. `src/solus/project-folders.ts` gives the section its folder list, its `.code-workspace` suggestions, and its add and remove command from the projects model in `solus-core/features/projects/`. The model owns each read. It keeps the copies by account and organization, and it reads a host again on each new connection. The app reads the projects from its start (`startSolus`). These are the intended differences:

- The section takes `solusProjectId`, and `member` names only the host. The section does not read `filesystemEnvironment.listFolders`, `filesystemEnvironment.scanFolders`, `projectEnvironment.update`, or the T3 session scopes. The permission to use the host stands in for both scopes.
- **One section for one project.** T3's project page shows one section for each Solus project that holds the folder, with the name of the Solus project as its title (`src/solus/FolderProjects.tsx`). The rows are the folders on the host of the checkout, then the folders on each other host. A row of a different host shows the name of that host where a row of this host shows the path. Each root has the upstream "Remove" button, also on a different host. A repository that a host found in a container has none.
- **Shorter rows.** A row has its name and one line below it. It does not show "Git repository" or "Folder". A folder that is not on the disk shows "Missing" at its end. A folder that a workspace file lists shows only its path below "Add {name}". The section has no text below it.
- **Menu of the project.** The heading of the section has a menu (T3's `Menu` with the `ControlPill` "ellipsis", as an account row has) with "Rename" and "Delete". "Delete" asks in an alert: "Delete {project}?", "Its folders and their files stay on the disk."
- The section has a slot for rows after the folders. Solus puts "Add folder" there. It opens T3's Add project source screen (`AddProject`) with a `solusProjectId` parameter. The screen then has the title "Add folder", and it does not show "New project". The parameter goes on to the Local folder, repository, and clone destination screens. The chosen or cloned folder becomes a folder of the project, no folder is added to T3's list, and the Add project screens close. The source screen's own environment list is the choice of host.
- **Make a project.** A checkout that is in no project gets the section "Project" with the row "Make a project". It opens T3's Local folder screen with a `projectWith` parameter (the first folder). The screen has the title "Second folder" and the button "Make project". It then asks for the name in a prompt ("Project name"), with the plain name of the two folders as the first value (`plainProjectName`: `solus` for `solus` and `solus-cloud`), and makes the project (`makeProject` in `src/solus/project-host.ts`).
- **A container.** The host makes the project of a container when a person adds the folder with T3's Add project flow (`addLocalProject`). The draft then opens in the container folder, and its heading shows the name of the project. `ThreadDirectory.folders()` leaves out each container root of a project (`isContainerRoot` of `@solus/client-core/projects`), so T3's project pickers, the project filter, and the Projects page do not show it. T3 Code has no list of Solus projects, so the phone has none: a person starts a session of a container from a folder inside it, or with Add project and the container folder.
- **Badge of a project session.** A session row of a session in a project (`projectId` on its record) shows the badge of that project, not the mark of one of its folders: the colour and the letters or emoji of the project record (`projectMark`) in the left part of a tile, and two of its folders in the right part (a favicon on a tint of its main colour, or the letter of the folder), and only their colours at sizes below 28pt (`projectIconCellsAtom`, over T3's `projectFaviconUrlAtom`). The main colour of a favicon is the strongest colour in the text of an SVG, else the average colour from the thumbhash of `expo-image` (`src/lib/projectFaviconColor.ts`). A project with one folder shows the favicon of that folder in one tile. The rules are shared with desktop and web (`@solus/client-core/project-icon`, `docs/plans/projects.md`). A session whose project was deleted, or that the phone has not read, shows its folder. The session list projection (`src/solus/session-list.ts`) sets `project` on the row and projects every row again when the projects change; `ThreadListV2Row` passes it to `ProjectFavicon`. The menu of a project on the project page adds **Icon** (a prompt: one or two letters, or one emoji) and **Colour** (Automatic and T3's 18 project icon colours). T3 Code has no Solus project, so it has no such menu items.
- **Project icon.** A favicon has no tile, as in T3. A full-square favicon has the round corners of the Solus tile. The phone cannot read the pixels of an image, so only a JPEG or a PNG with no alpha channel counts as full-square (`src/lib/projectFaviconFit.ts`), and a black mark gets no light tile in dark mode, as it does on desktop and web. With no favicon, T3 draws two letters on a pale colour. Solus draws one letter (two from 28pt) on a solid colour from `PROJECT_TILE_COLORS`, the same tile as its other clients, which the maintainer approved. The link chips (`ProjectChipIconImages.tsx`) use the same letter and colours.
- "Remove" on a folder that the project cannot be without is refused by the model, with the text of the shared rule ("A project has at least 2 folders, or one folder that holds repositories. To remove this folder, delete the project."). The section shows it in its failure alert. A folder that is inside a folder of the project, or that holds one, is refused the same way.
- The route `SettingsProjectOverview` opens the Solus project page (`ProjectSettings` in `src/solus/HostSettingsControls.tsx`). That page and the unmounted `SettingsProjectOverviewRouteScreen` both show the sections through `FolderProjects`.
- **Project naming.** The Worktrees settings page has the section "Project naming" below the branch naming: "Generated name" or "From the folder names" (the personal setting `codebaseNaming`).

The repository screens of a thread also match T3 Code pull request 35925. In T3 Code, a thread reaches the tracked folders of its project. In Solus, a session has one working directory and a list of session folders (`docs/plans/projects.md`): the members of its project on its host, the folders that a person or the agent attached, and, in a task folder, the session's own worktree of each repository. The host owns that list. `src/solus/session-repositories.ts` has the rules that translate it, and `ConversationController` has the commands. These are the intended differences:

- **Draft.** The phone and tablet open drafts on the `Thread` route. `NewTaskWorkspaceControls` shares T3's workspace, repository, and branch controls between that route and `NewTaskDraftScreen`. The controls were checked against public T3 Code at `a6516fb97172614ce9dd53d904795db5ac1ec77f`. The Solus adapter dismisses the draft keyboard before opening the repository or branch picker and writes the choices to `ConversationController`.
- **Project of a draft.** The draft heading opens T3's project picker. The heading and its compact control show the selected project's badge from the scoped project record. Solus adds a searchable Projects section from the same store. The row "Only this folder" gives a draft no project. A row uses the current host when it has a folder, or opens a menu of folders on other hosts. A container row opens the root folder. A saved draft keeps an explicit choice in its project stamp. A folder in one project gives the draft that project by default. A folder in more than one shows a Project menu with one item per project and a check on the current choice. "Only this folder" goes to the host with each prompt (`noProject`).
- **A project that forms by itself.** The host gives a session with no project the one project that holds its project folder, or makes one when a second folder is attached to the session. `ConversationController` gives the run the project of the `session_project` event, so the next prompt names it. The thread feed of the phone shows no divider for a `codebase_formed` activity: T3's feed has no line for a move into a worktree, so there is no pattern to follow, and `TranscriptModel` does not keep the activity. "Delete" in the menu of the project on the project page is the way back.
- **Repositories of a new worktree.** `useWorktreeRepositoryChoices` reads the members of the draft's project (`projectFolders.members`), not `project.trackedFolders` and `filesystemEnvironment.listFolders`. A draft with no project is in one folder: it has one checkout and no repositories control. `resolveWorktreeRepositories` replaces `resolveWorktreeRepositorySelection`: the default limit counts the working repository, as the host's `planTaskFolder` does. The checklist shows a submodule and a repository with no commit as rows that cannot be chosen, with "Submodule" or "No commit" below the name. The `NewTaskRepositories` route takes `environmentId` and `threadId` for a Solus draft, as `NewTaskBranch` does, and both flows share one list component.
- **Base branch of a plain folder.** T3 Code has no base branch field for a project folder that is not a repository. The run sends the base `HEAD`: no repository has a branch with that name, so each one starts from its default branch. The control shows "Default branches".
- **`ThreadRepositoryRows`.** Its props are `threadRef`, `controller`, and `onOpen`. A row is one session folder at its own path. It does not read `filesystemEnvironment`, the T3 session scopes, or the checkpoint scopes of the thread, and it has no `taskFolder`, `projectId`, `reachesTracked`, or `explainsEmpty` props. The rows still go through T3's `threadRepositorySections`, with its fold after four rows. A row reads the branch and the changed files of its folder with no line totals, and its description then has no `+` and `−` counts. The detail of a row shows the mark of the folder (Worktree, Attached, Created, Not attached) when it has no pull request number.
- **Other repositories.** In a task folder, the list is the host's `sessionWorktreeCandidates`, and a pick calls `sessionAddRepositoryWorktree`. In each other session with a project, the list is the `git` members that are not rows, and a pick is T3's pin, kept in memory only (`thread-repository-pins.ts`, unchanged). A session with no project has no such row. The line below "Other repositories…" is "Add a worktree" or "Show in this thread".
- **Git sheets.** `GitOverviewSheet`, `GitCommitSheet`, and `GitConfirmSheet` read `repositoryCwd` and `repositoryName` through `useCheckoutGitTarget`. The overview of the thread shows `ThreadRepositoryRows`, and a row opens the same sheet for that repository. The Git calls of a repository sheet use the context of the folder (`sessionFolderContext`): the working directory is the folder, and the session id stays the thread's. The sheet of a repository has no "Review changes", "Choose branch", or "Branches & worktrees" row, and it adds "Track with Git" for a folder with no repository, "Attach" for a folder that the agent was not given, and "Detach" for an attached folder. A pinned repository that is not a session folder shows "Not a folder of this thread" and has no Git action.
- **Linked folder.** The overview of a thread whose working directory stands in for a plain folder in a task folder (`taskFolderOf`, `primaryIsWorktree` false) shows the section "Linked folder" with one line: "An edit here changes the original file."
- **Review.** `useCheckoutReviewSections` reads the patch of each repository with `repositoryPath` and joins them with T3's `reviewTurnDiffText`, so `ReviewSheet`, `reviewModel`, `useReviewDiffData`, and `reviewFileVisibility` need no change. The repository groups are the repositories that have changes in the section. The change summary of the session (`sessionTree`) orders and names them. Each repository counts its own turn snapshots, so the turns join by `traceId`, and the number of a turn over several repositories is its place in the joined list.
- **Unchanged T3 files with no Solus use.** `use-selected-thread-git-state.ts` and `use-selected-thread-git-actions.ts` serve only the unmounted `GitBranchesSheet` export. `projectThreadStartTurn.ts` and `threadOutboxDelivery.ts` build the T3 start command, which a Solus session does not send: the first prompt of the run carries `projectId` and `worktreeRepositories`.
- **Question card.** The attach card of the host is a normal question, so T3's pending input card shows it. `src/solus/pending-question.ts` has the translation. In T3 Code, typed words take the place of a chosen option. A Solus answer is the chosen option, then ` — `, then the typed words (`formatAnswer`): the attach card reads the words as the name of the project that the attach makes. So `pending-question.ts` has the draft rules of a Solus question (`toggleQuestionOption`, `typeQuestionRemark`), and `PendingUserInputCard` reads `isQuestionOptionSelected`: a chosen option stays chosen while the answer field has words, and a second tap on it takes the choice back. The card has no other change.
- **Model picker.** For a session in a task folder, the picker gets the project folder of the session record, because the path of a task folder names no project.

`vite.config.ts` sets `server.fs.deny` without Vite's default `**/.git/**` entry. A Solus worktree is in `<repository>/.git/solus/worktrees`, and with the default each test of the `react` project fails before it starts.

The Sessions settings page (`SolusSessionSettings` in `src/solus/Settings.tsx`) shows **Default worker model** and **Fallback model** as lists of choice rows, in the same form as its Default agent and Default permissions sections. T3 Code keeps a fallback model (`fallbackModelSelection`) for each project in its server settings, and the T3 mobile app has no control for it. In Solus the two models are personal settings that follow the person to each host, so they are on the personal Sessions page and not on a project page. A tap saves the model at its default reasoning level; desktop and web also choose the level. The rows come from `solus-core/features/settings/worker-model-choices.ts`.

The started-session card follows the model row in T3 Code revision `58b7878eb750d3e1f80b9a0a42b8802efba2adda`. It shows the provider icon, model display name, and reported reasoning effort. Solus supplies the child session's settings from live dispatch and saved tool history.

A tap anywhere on a started-session card opens the child thread. It uses the thread inspector when available. A linked host without a direct connection opens through the parent host in read-only mode.

The Add machine card (`add_host`, question kind `host-link`; `docs/plans/add-machine-card.md`) keeps T3 Code's link request card in `src/features/threads/LinkRequestCard.tsx`: the card with its reason and Decline, the machine sheet with the ranked rows and "Other machine…", and the step rail for a code. These are the intended differences:

- The conversation places Add machine, provider sign-in, cloud machine, and secret requests at their request event in the feed. Reconnect restores outstanding requests from the host. A secret request keeps the composer hidden while it accepts a private answer.
- The rows come from `rankAddMachineCandidates`: the hosts this phone knows (not the session host), the SSH targets of the session host (`hostsListSshConfigHosts`), and the servers that the last nearby scan found. Each row names its way. The sheet has no access picker: the session host pairs as its owner.
- Add calls the session host's own RPCs: `hostsAddOverSsh` (with a password field when SSH refuses the key, and `host.sshProgress` on the card), `hostsPair` with a check code that the card shows with a countdown, or `hostsPair` with a code that this phone makes on the target (`connectionsGeneratePairToken`) or that the person types. A typed code is checked with `classifyPairSecret` before it is sent. A refusal shows its message and keeps the card open. On success the card answers with `respondQuestion` and the outcome only. The logic is in `solus-core/features/conversation/lib/add-machine-card.ts`.
- T3's Connect device approval (`ConnectDeviceApprovalCoordinator`, `connectDeviceApproval.ts`) shows Solus approval requests: `solus.pairApprovals` (`solus-core/features/settings/pair-approvals.ts`) watches each connected host where this phone holds `host.local.reach`. The alert adds **Review**, which opens the host's page. The host's page (`SolusHostDetail`) shows the pairing code and the open requests (`src/solus/HostAccessSection.tsx`). Its `pairCode: "new"` parameter makes a code when the page opens; the card's "Show a code on <name>" link uses it.
- **Sharing & access → outside apps (Solus only).** T3 Code has no outside-app (MCP) feature on mobile. Solus keeps it only on Settings → Sharing & access (`src/solus/SharingAccessSettings.tsx`): the host picker; the directory of cloud apps (`OutsideAppsSection.tsx`: Connect, Connected, or Needs address, and a manage sheet with Disconnect); Where apps reach this host (`AppAddressesSection.tsx`); Devices (`HostDevicesSection.tsx`); and Approve a sign-in. Connect is one sheet (`OutsideAppConnectSheet.tsx`: access switch, handoff button, code with Copy and time left, waiting line), not steps; with no internet address it shows the three ways (Tailscale Funnel, Solus Cloud, your own address). The host page only links to Sharing & access. Approved design: Paper "Solus — App Manage pages", artboards G2e, G2f, Phone · Sharing & access, Phone · Needs an internet address, and 8 · Phone · Approve a sign-in.
- An outside app's sign-in is also approved on the phone (plans/035 §0.5). T3 Code's mobile app has no such flow. When the person chooses Approve in Solus on the app's sign-in page, the page shows a check code and a QR code of `solus://approve-app?host=<installation id>&request=<request id>`. The phone camera opens the link in the app. React Navigation does not route it (the `filter` and `getInitialURL` of `appLinking` in `src/App.tsx` skip it, so a cold start restores the workspace). `AppSignInCoordinator` (`src/solus/AppSignInSheet.tsx`, mounted beside `ConnectDeviceApprovalCoordinator`) reads the link and shows one `Sheet` over the current screen. `solus.appSignIns` (`solus-core/features/settings/app-sign-in.ts`) finds the host whose installation id the link names (the host's own answer, else the saved entry, else the registry id). It waits while the host list and the directory are still loading, and then says "This sign-in is for a host this phone is not connected to." It reads the sign-in with `connectionsReadAppSignIn({ requestId })`. The sheet shows the app's name, "Access goes to {place}", a note when the app is on the computer that opened the page, the access with its effect, the time left, "Only approve a sign-in you just started.", **Deny**, and **Approve** (`connectionsDecideAppSignIn`). Approve is off once the sign-in expired. A refused decision keeps the sign-in open with the reason. After a decision the sheet says "Approved. Go back to {app}." **Approve a sign-in** on Use Solus in other apps opens the same sheet with a field for the check code (`normalizeCheckCode`, then `connectionsReadAppSignIn({ checkCode })`). A newer sign-in replaces the one on screen, and a late reply for the earlier one is dropped. The sign-in page names the `solus` scheme only, so the camera opens only the production build. A development or preview build also accepts the link in its own scheme (`solus-dev://approve-app?…`, `solus-preview://approve-app?…`) when it is opened by hand, and the check code works in every build. The in-app QR scanner of Add Environment does not read this link.
- The SSH step takes a key. On an SSH config alias, a line shows "Key: from ~/.ssh/config" with **Use another key…**, which shows the Identity file field. The row **Other machine…** has one field for an SSH target or a Solus address (`otherMachineWay` in `@solus/client-core/add-machine-candidates`: a URL, a pair link, or `host:port` without a user is an address; anything else is an SSH target), the same rule as on desktop and web. An SSH target there also shows an **Identity file (optional)** field. The agent's `sshTarget` selects the alias with that name, else this row with the target filled in; its `identityFile` fills the field. **Browse** lists the files of the session host from `~/.ssh/` with T3's folder browsing (`IdentityFileField` in `src/solus/`). When SSH refuses a key that other users can read (`key-permissions`), the card shows **Fix permissions**: the card sends the same add again with `fixIdentityFilePermissions`, and the session host fixes the key (chmod 600) before it adds. A missing key ("No file at …") shows below the Identity file field.

The machine card of a cloud machine tool (question kind `cloud-machine`, plans/035-cloud-machine-tools.md §6) uses the same parts as the Add machine card: a request in the transcript with its reason, Decline, and "Waiting for an editor", and a `Sheet` with Settings choice rows (`src/features/threads/CloudMachineCard.tsx`). It has three modes: create (organization, name, size, packages, setup script), edit (packages and setup script, with a restart warning for a machine that runs), and join (organization). The ask holds every value that the card shows, so the phone makes no account call. The card only answers with `respondQuestion`; the host tool makes the change. The logic is in `solus-core/features/conversation/lib/cloud-machine-card.ts`.

The Sign in card of `add_host` (question kind `host-providers`, `docs/host-provider-sign-in.md`) uses the same parts as the Add machine card: the card with its reason, a full-width action, and quiet links (`src/features/threads/HostProvidersCard.tsx`). It shows when the provider that the work needs is not signed in on the machine that was just added. Approved difference (2026-11-26): T3's provider screen (`SettingsProviderAccountsRouteScreen`) is not routed in Solus, so the phone signs in from the card itself, in its own browser, with the new host's `seatConnectStart` and `seatConnectSubmitCode`. The person stays in the conversation. **Manage host** opens the host's page (`SettingsEnvironmentDetail`), and **Not now** is the card's only answer. The session host closes the card when the new host reports the sign-in. The logic is in `solus-core/features/conversation/lib/host-providers-card.ts`.

T3 Code has no way to add a machine over SSH. The Add environment screen (`ConnectionsNewRouteScreen`) adds the row **Add over SSH** below the "Or enter it" group (`src/solus/AddOverSsh.tsx`, `use-add-over-ssh.ts`). The row shows only when a connected host gives this phone `host.local.reach`. It opens a `Sheet` with **Run from** (those hosts, the last connected first), **Target**, **Identity file (optional)** with **Browse**, and **Link to my Solus account** while the phone is signed in (the account issues the link ticket). Add calls `hostsAddOverSsh` on the Run from host and shows its `host.sshProgress` steps. A refused key asks for a password or passphrase, which goes only into the next add. `key-permissions` shows **Fix permissions**. A linked machine makes the phone read the account's directory again; a forwarded machine makes it read the forwards of the Run from host. A new route for a saved host shows no row.

Sync settings (`docs/plans/settings-sync-hosts.md`) adds rows that T3 Code does not have, with T3's `ListToggleRow` (`src/solus/SyncSettingsRows.tsx`). T3 copies nothing at pairing; it writes a change of a shared server setting to each selected environment. These are the intended differences:

- The pairing screen (`ConnectionsNewRouteScreen`) has a **Sync settings** row above T3 Connect, and the Add machine sheet has one above **Add**. Both are on by default and hidden while signed in. A new route for a saved host shows none.
- The environment page (`SettingsEnvironmentDetailRouteScreen`) has a **Settings** section with the host's **Sync settings** switch, below **Connection**.
- T3's Settings environment picker is unchanged. When it shows one environment, the personal settings on screen are that host's copy (`settings-environment-filter.tsx`); otherwise they are the home host's.

The native voice recorder stays with the draft that started it when the user opens another session. Solus cancels its draft operation if that draft is discarded or its session is archived. A chat table’s native context menu copies the table as HTML and tab-separated text. Dragging a file pill to Finder or File Explorer is a desktop shell action. Mobile uses its existing file actions.

Queued message edits use T3's queue sheet, composer, and model picker. Solus
loads the queued message's saved options and submits explicit picks with the
message's revision. A text-only edit keeps the host's saved choice. Runtime mode
stays with the session.

T3's Linked environments section and batch link sheet are not used. A person's
machines reach each other with no step (`docs/plans/host-reach.md`): the phone
introduces the hosts it owns and follows their pairings. While signed out, it
also follows introductions. The phone verifies and pairs directly with the new
machine before it appears in the Environment picker. A machine forgotten on the
phone stays out of this automatic pairing. The linked session sheet uses the
Solus Cloud copy when available and the source host's read-only transcript
pages for paired machines or remote child sessions.
Connect uses a separate device pairing through a known machine where possible
and the existing add-environment form when a code is needed.

An organization policy can turn off "Save sessions to Solus Cloud"
(`sessions.limits.sessionCloudSync: false`). The account directory gives that
answer to the phone (`AccountSession.savesSessionsToCloud`). The machines are
then the one source of the organization's sessions: the session list has no
row from the organization's Solus API (`CloudSessions`), and the linked session
sheet does not read a cloud copy. With no machine to read from, the sheet shows
"Solus Cloud has no copy of this session. It is stored only on the machine that
ran it." in T3's failure card. No T3 file is changed for this. T3 Code has no
such policy.

The environment page of a host that this phone owns (`canReadPairings`) adds the
read-only section "Machines it reaches" below the pairing code. It lists each
machine once: the host's pairings with their health, then its introductions
(`reachedMachines` of `@solus/client-core/reached-machines`). `HostReach`
(`solus-core/features/hosts/host-reach.ts`) reads the introductions again on
`host.listChanged` and on each accepted connection, and does not show a read from
an earlier server session. T3 Code has no such section.

T3's Nearby hosts list on Add environment keeps its tap to connect one host. A
"Select" control in its header changes the rows to checkboxes, in the style of the
removed T3 batch link sheet, with "Select all" and "Add N hosts". Add sends one
approval request to each selected host, all with one check code that the list
shows with a "Stop" button (`AddSeveral` in `src/solus/add-several.ts`,
`SolusApp.pairByApproval`). An added host leaves the selection; a host that
fails stays selected with its error. Leaving the screen stops the requests.

The Solus account page (Settings → "Solus account & sync") adds a "Solus Cloud
address" control below the sign-in row (`src/solus/CloudAddressSetting.tsx`). While
signed out, the row "Use a different Solus Cloud address" opens a field for the
address of a control plane that an organization hosts itself, with "Save" and "Use
app.solus.sh". While signed in, the page shows the address and says to sign out to
change it. The address is kept in device storage, and a sign-in kept for one address
is not used at another (`plans/034-one-cloud-machine-kind.md` §7,
`docs/solus-cloud-address.md`). T3 Code has no account and no such control.

The conversation feed uses T3's subagent rows and groups from revision `a7a6126a7d9b364c0fbef3f7fe1a087c4b004393` for provider agents and sessions started from the conversation. The Solus adapter supplies agent status, reports, and local or linked child thread targets. Provider-managed transcripts are available from the Agents sheet.

Solus uses its state marks in the subagent rows and group header. The group
shows active work first, then failure or completion. Screen readers still
read the individual status and the group status counts.

On phones and tablets, a child session's report updates its existing T3
subagent card in live and saved conversations. When history has only the
short update, the card shows it until the full report arrives. The parent
can summarize the results in its reply and link to each session
(`docs/plans/meta-thread.md`).

The conversation adapter passes the recorded sender of each delivered prompt to the T3 feed. Agent follow-ups and scheduled runs use the upstream folded rows. Text-only pull request and resource watch notices use the upstream monitor activity in live and saved conversations. Notices with attachments keep their message row so the attachments can be opened.

Claude follow-up calls use the collapsed T3 work log checked at `c6df984916017c3e0bc4423b23be57f91433f299`. The host uses the provider task ID to associate resumed work with the original agent. A call with an unlinked text report or child transcript keeps that output in its disclosure. Calls with interactive host resources expose the result from the work-log row.

A provider agent with a native tool call ID opens its transcript from the conversation row, using the same screen as the Agents sheet. The row shows the provider name when the host omits the model and includes the model when supplied.

Session worktree setup uses the T3 setup header, working-row chip and Details sheet. A successful setup retires when the agent starts. The sheet also exposes Solus repository substeps, host output and recovery actions. System notices and context compactions use T3 activities. Host operations that need their own attachment or recovery controls use the work-log disclosure layout.

A worktree offer shows its actions, then the host’s decision and branch, in a borderless transcript row. Inline review guides use the inline preview frame. Secret requests use T3's masked input and buttons, with one field per requested secret and private delivery through the Solus host. Closed and full-screen MCP apps use T3's feed placeholders. Inline and docked apps have no outer border. A saved app can be docked above the composer.

MCP calls use T3’s work-log activities for both Claude and Codex. Expanding a call shows its details and any returned media. A tool with an MCP app can show the app separately while it runs and hand it over to the saved app when it finishes.

A paste with 100 or more line breaks becomes a pasted-text attachment, also when it is smaller than T3's 32 KB limit. `pastedTextDisposition` in `packages/client-runtime/src/textPaste.ts` has the rule, and the native composer editors get the limit through the `textPasteThresholdLineBreaks` prop. Paste as Text (Command-Shift-V) still keeps the text inline. The desktop and web composer use the same rule (`isLargePaste`).

- **Claude Auto.** The thread settings sheet uses the disabled runtime choice
  and source labels from T3 Code #43162. The scoped Solus host query checks the
  selected checkout and provider settings. The existing system notice row shows
  a fallback reported by the Solus host.

The Solus provider-agent transcript uses child activity from the parent conversation watch while it is available. It keeps the existing saved transcript loader and T3 read-only history view.

Solus adds projects to the existing Pull requests project filter. T3 Code
[#44399](https://github.com/pingdotgg/t3code/pull/44399) uses tracked repository
folders within a project. Solus supplies the reachable checkout paths from
its project membership as T3's project IDs, and keeps the existing query,
paging, filter, and detail routes.

The Jira Service Management issue composer follows T3 Code PR #39942's
two-line composer, audience menu, and internal note label. Solus starts each
comment with an empty audience. The selected host posts it with Solus task
RPCs and retains any unsent comment and its audience for retry or discard.

## Source attachment previews

The draft and sent attachment screens use T3's shared preview classifier.
Linux MIME labels for shell scripts, TSX, MDX, CommonJS TypeScript, Perl, awk,
csh, PowerShell, and batch files now open the source or Markdown preview
([#45684](https://github.com/pingdotgg/t3code/pull/45684),
[#46563](https://github.com/pingdotgg/t3code/pull/46563),
[#46619](https://github.com/pingdotgg/t3code/pull/46619),
[#51387](https://github.com/pingdotgg/t3code/pull/51387)). The preview still
checks the bytes before it displays text.

JFIF photos open as JPEG images in Files and in image previews
([#51756](https://github.com/pingdotgg/t3code/pull/51756)).

The shared extension map gives `.cu` and `.cuh` files the bundled CUDA lexer in
Files and diffs ([#51146](https://github.com/pingdotgg/t3code/pull/51146)).

## Organization Insights link

Approved Solus difference (maintainer, 2026-12-01). Upstream T3 has no Insights screen. Signed in, Settings → Solus account & sync (`SolusAccount` in `src/solus/SettingsPages.tsx`, a Solus page) has an Insights section with one row for each organization of the account, from the account session's directory read. A row opens the web Insights page in that organization's scope (`organizationInsightsPagePath`, `/insights/org/<id>` on the account origin) in the system browser. Solus Cloud shows each member the turns they may see (`docs/insights-visibility.md`). The phone adds no loader: the organizations are the ones the account page already reads.

## Checkout file downloads and folder links

The Files menu and chat file links use the existing T3 native share action. For checkout files, the Solus asset adapter requests an attachment URL from the selected host. This applies to source and binary files as well as media. The T3 file tree uses the existing shallow directory query. The Solus host uses the checkout root to check folder links and exclude cycles. See [T3 Code #33827](https://github.com/pingdotgg/t3code/pull/33827) and [#44381](https://github.com/pingdotgg/t3code/pull/44381).

## Composer file search in every folder of the session

Approved Solus difference. The T3 `@` menu in `use-composer-command-menu.ts` keeps its trigger, rows, debounce, and insertion. Upstream `useComposerPathSearch` sends `projects.searchEntries` through the T3 connection for one `cwd`. No Solus host answers that method, and the T3 connection has no entry for a Solus host. `useComposerPathSearch` in `src/state/queries.ts` now uses the Solus adapter `searchFiles` in `src/solus/checkout-files.ts`. The adapter calls the host's `searchFiles(query, roots)`, as desktop and web do. The roots are the working directory first, then the other folders on the conversation's host, without duplicates (`useSearchFolders` in `src/solus/use-session-controller.ts` and `composerOtherFolders` in `src/solus/composer-folders.ts`): for a started session, each session folder where `granted` is true; for a draft, the roots of its project on that host. A conversation with no other folders searches one root. The host ranks the matches. A match in another folder inserts its absolute path, and its row shows `<folder>/<path>` from the match `label`. Access comes from `useCheckoutAccess` (host connection and `host.files.read`), and each read is keyed by account and host. Results from an earlier folder set are not shown while the new set is debounced.

## Composer project references

This partial import of [T3 Code #44864](https://github.com/pingdotgg/t3code/pull/44864)
adds project folders to the existing `@` menu. `ThreadComposer` uses the
existing host-scoped project collection in both the new draft and session
routes. Solus also leaves out the current project and its synthetic Home
folder entry. The folder link encodes the absolute path root so the Solus
host treats it as context. The native editor uses its existing file link chip.

## Files search in every folder of the session

Approved Solus difference. The T3 Files tree (`ThreadFilesTreeScreen` and the tablet `ThreadFileNavigatorPane`) keeps its search field, debounce, filtered tree, and its search through `searchEntries` for the tree's root. Upstream searches one `cwd`. `useFileTreeEntries` now takes `otherFolders`, the same folders as the composer `@` search (`useSearchFolders`). The Solus adapter `searchFolderEntries` in `src/solus/checkout-files.ts` runs `searchEntries` for each of those folders: the same host file index, substring filter, and limit of 200. It does not use the ranked host `searchFiles`, because the tree sorts matches by name and so discards the rank, and that search sends only 25 matches and no truncation flag. Matches in another folder show after the tree as flat rows labelled `<folder>/<path in folder>`. A row selects the absolute path, and the Files route opens it with the session's `cwd`, as an `@` mention of another folder opens. Folder matches are files only, because a row in this list cannot expand. A folder at or inside the tree's root is not read again, and a match inside the tree is not shown twice. A failed or truncated folder search shows the existing error and "more results" notice, and the tree's own matches stay. A folder opened from the tree, and a draft, which has no session yet, search only their own root.

## Session row layout through T3 Code PR #42576

This partial import applies T3 Code PR #42576 (head
`22572271ffdf606d9bd76ffc12597e45f57d9afa`) to the mobile session list:
`packages/client-runtime/src/threadRowLayout.ts` with its tests, the device
preference `threadRowLayout`, `features/threads/thread-row-layout.ts`,
`ThreadRowLines` and `threadRowItemNode` in `thread-list-v2-items.tsx`, the
**Settings → Session rows** route (`SettingsThreadRowsRouteScreen`,
`ThreadRowLayoutLanes`), and the upstream translations of its strings. With no
saved layout the card is unchanged.

Solus differences, kept small:

- The page is named **Session rows**, as Solus names threads sessions.
- `ThreadRowStatus` draws the Solus state marks (dot marks with the elapsed
  time, line glyphs, and Woke), not T3's status labels. The list and the
  preview share it.
- The project icon item carries the session's project badge. The Provider
  item shows the current provider.
- The automation mark stays in the top line's trailing slot with the queued
  message mark.
- The web sidebar is the Svelte workspace UI, not T3's web client. Desktop and
  web keep their own synced setting, `sidebarRowLayout`
  (`docs/plans/sidebar-row-layout.md`).

The same PR's thread details card block ordering is in T3's web client only,
so it is not part of this import.

Compared with T3 Code main `a23a8291c6b7251dd02553aaf6428d248bfd0d5c`
(2026-11-30), the layout model, its tests, and the lanes are unchanged since
the merge (`3952ee33ec518cf822dbe1b111f9272808692a87`).
`features/threads/thread-row-layout.ts` takes the later upstream version from
T3 Code PR #45832: it reads only the saved layout from the preferences and
keeps the resolved layout while it is the same. The rest of #45832 (swipe
actions on demand) is not part of this import. The Session rows sample gives
its provider no `history`, as upstream does.

Product decision (2026-11-30): the mobile editor follows upstream. The Solus
additions to the desktop and web editor (one to four lines, a hidden status
that keeps its mark, and the dialog with a sidebar preview) are not added
here.

## Continue on another host (T3 Code #44775)

Ported from T3 Code PR #44775 at nightly `v0.1.14-nightly.20261130.5479`
(`9c5dea3b06f06f9882537fff85c97566fbf15892`), as
`docs/plans/continue-on-another-host.md` §7 decides. Solus says "Continue on
another host", never move or handoff, and the copy on the source host is not
read-only.

- **Host picker.** There is no sheet of its own: the entries open the
  Environment screen that a draft uses to change its host
  (`NewTaskEnvironmentPickerRouteScreen`, route `NewTaskEnvironment`), with
  `continueOn: { environmentId, threadId }`. In that mode it lists the session's
  host, checked, then the hosts from `sessionContinuationTargets` on the
  session's host (`continuationTargetsQuery`, `continuePickerRows`), each one
  that cannot take the session disabled with its reason ("Offline", "Not
  reachable", "<Agent> not signed in", "<Agent> not installed") in the row's
  muted line, with no connection details. Under the rows, the count of other
  changed files that stay is a muted line, not a callout. A pick calls
  `sessionContinue`. T3's
  project picker and link creation are not ported: a Solus target is a host
  the source host already reaches, and the host restores the code.
- **Entry points.** The long-press menu of a session row
  (`continue-on-host`), the command palette (`continueOnHost`), and a Solus
  action in the thread header (plan decision 2; upstream has no header entry).
  The header action and the sheet are disabled, with the reason, while a
  continuation is pending or continuing, while a message waits in this
  device's outbox, or for a person without `drive.prompt`. A row offers the
  entry without opening the conversation; its sheet reads the continuation.
- **Card.** `ContinueHostRequestCard` is T3's `HandoffRequestCard` for the
  question kind `continue-host`. It opens with the agent's `chosenHostId`
  chosen and answers with `respondQuestion` and `continueHostAnswers`. It shows
  only its title ("Continue on <host>?" or "Continue on another host?"), the
  agent's reason, the host list when no single host matched, and Continue and
  Not now. An answered card stays in the transcript as one line, "Continued on
  <host>" or "Stayed here" (`TranscriptModel` keeps its `answers`, which the
  host records with the chosen host's label), as upstream's collapsed row does.
- **Notice.** `ContinueOnHostNotice` is T3's `ThreadHandoffCard` (aligned with
  T3 Code `b365b194540eee2273ddbba6c08e6de89cd92b44`), above the composer: its
  card, a bold title of the state (never a generic label such as "Note"; in the
  danger colour when failed), a detail line, and compact buttons, with the same
  words as desktop and web: pending ("Continues on <host> after this turn",
  "Sending a message keeps it here instead.", Keep here,
  `sessionContinueCancel`), continuing ("Continuing on <host>…"), failed
  ("Could not continue on <host>", the short reason of
  `continuationFailureReason`, Try again opens the host picker, Dismiss calls
  `sessionContinuationDismiss`), and continued ("This session continues on
  <host>", "Its next turn runs there."). Solus does not call the copy here
  read-only. On `continued` the screen follows the session:
  `SolusApp.followContinuation` resolves the target's installation id to this
  phone's host and calls `moveConversation` once for each continuation, and the
  route is replaced with the thread on that host. Open on <host> shows only when
  this phone reaches the target; else the notice has Dismiss alone.
- **State.** `ConversationController.continuation` comes from the watch reply
  (`WatchSessionResult.continuation`) and each `session_continuation` event; the
  store's meta carries it.
- **Sync setup.** A setup card with the `sync` step names its sub-steps and its
  failure with `@solus/client-core/session-sync-card`, and a failed turn with
  `recovery: 'sync'` offers Retry (`retrySessionSync`).

Branch pull request dismissal uses the Solus session's link state and the Git
sheet to run the link and unlink operations used by Linked items. The T3 thread shell can suppress
its own branch fallback (upstream PR #46662). Solus also reads live Git status
for shared checkouts, so the Git header, sheet, and repository rows apply the
same dismissal to that display. Git actions still use the full checkout status.

## Attach Browser captures to chat

T3 Code [#46418](https://github.com/pingdotgg/t3code/pull/46418) stages saved
Preview captures in the originating chat. Solus mobile exposes the same action
on its host capture cards in the shared phone and tablet thread feed. It keeps
the T3 draft attachment store and media player. The selected Solus host
validates the capture and stages it in the thread's upload folder before the
native composer stores the local preview and upload reference.

## Draft image annotations

T3 Code [#45251](https://github.com/pingdotgg/t3code/pull/45251) adds
arrows and text to its web image editor. The upstream phone and tablet
composer has an image preview and no editor. For the requested Solus mobile
support, the shared composer keeps tap-to-preview and adds an Annotate action
on ready image tiles. The full-screen editor uses native controls and a
local canvas to flatten marks at the draft image's original pixel size.
The existing attachment preparation and host upload paths replace the
image only after save succeeds. Cancel and failed saves keep the original.

## Public T3 Code partial import through 2026-12-02

Compared public main `0353e276be35d8ab1a84d0d009db8c5bb7388cdd` with
`620cf4770d992d642f822a13dc2539c2605a3500` over `SOURCE_PATHS`, including
previous partial imports. Prepared the changes against Solus main
`0c440095e60f4d5ebd0561bab8d37244636d258a`. The full import base stays at
`620cf4770d992d642f822a13dc2539c2605a3500`. The full source merge preview
reported 296 conflicts before resolving the selected changes. The preview
excluded the combined workspace and app manifests and the lockfile.

- Both workspace layouts use the registered `ThreadRouteScreen` for saved
  sessions and drafts. Its `ThreadComposer` keeps the command menu closed
  in Markdown code, including an open fence (#46750, #47161). Outside code,
  the shared menu still uses the scoped file, pull request, and session
  queries. Editing a queued prompt keeps its final skill as a chip (#47322).
  `beginHostQueuedRunEdit` uses the shared `beginQueuedRunEdit`, and
  `sessionQueueChange` still checks the revision and keeps the original
  host files. A run that starts during an untouched edit clears the edit.
- The thread, issue comment, and scheduled-task composers use T3's shared
  dictation focus handoff (#47246). It moves screen reader focus to Finish
  when recording opens and back to the microphone when it closes. The
  recording controller and issue draft and post handlers still use their
  current scope. The registered issue detail calls `issuesComment` and keeps
  the draft and audience when the post fails.
- `IncomingShareProvider` passes the Android item's file name to the
  registered draft route when a share has both a photo and another file
  (#47147). `useDraftShareImport` uses T3's existing draft import and retry
  handlers. The selected host still stages the files through the existing
  upload registry and admits the first prompt.
- The native Markdown dependency is now T3's `1.2.0-t3.20` archive
  (#46892). The shared selection-copy handler adds composer context
  to the native clipboard while keeping rich text. A newer clipboard entry
  takes precedence. The conversation feed also keeps a Codex follow-up
  label as text (#47369), accepts leading plus signs and decimal points
  in SVG dimensions (#47098), and uses the updated shell work-log parser
  (#45342, #47493). File and attachment previews still use the selected
  host's authorized `readProjectFile` and signed `assetCreateUrl` reads.
- The thread Git menu keeps accented letters and vowel signs together
  when it shortens a branch name (#47096). The shared picker still reads
  `worktreeBranches` and checks the selected checkout before changing
  branches. The registered session review uses the shared file visibility
  hook without rebuilding the ordered file list on fold (#47128). The
  updated Pierre parser keeps exact paths in mode-only diffs (#47084).
  Review still loads the patch for the selected session or PR through the
  existing scoped adapters. Thread list search and the command palette no
  longer highlight ignored commit SHA substrings (#47507). Archive still
  reads scoped snapshots and restores with `listActions.unarchiveThread`
  and the personal archive operation.

Solus resolutions:

- The registered saved-session and draft model sheets use the existing
  Solus model options store. They send the chosen effort to
  `ConversationController.updateRun` for the next prompt and keep queued
  choices with their edit revision. The shared picker now writes its own
  model memory only at Save, and only for callers that restore from it
  (#47229). The Solus picker has no separate device-wide write.
- Android keeps the selected clipboard item from the paste event, the
  Solus clipboard label, external link preservation, and the line-count
  threshold for long text. The native Markdown archive remains unmodified.

Remaining work:

- The Stop confirmation in upstream `ThreadRouteScreen` (#45111) uses an
  interruptible `RunId` and passes it to the host. The Solus route calls
  `ConversationController.stop` through `useThreadScreenData`. The typed
  `HostApi.stopSession(sessionId)` cannot reject a confirmation for a turn
  that has already ended. It needs a target turn or setup revision before
  the mobile route can use that confirmation.
- The upstream project recovery and thread move (#47234) use
  `threads.moveWorkspace` from the thread route. The Solus route has no
  scoped operation to move a saved session to a different project with
  its checkout, project membership, and permissions checked together.
- `usePullRequestList` uses `prListProjects` results with counts on each
  scoped row. It has no separate T3 line count cache to patch (#47381).
  The mounted Android app connects through the Solus host registry, so
  the T3 connection driver priority change (#46848) still needs a check
  against the saved Solus routes. Earlier native dependency, connection,
  queue attachment binding, and linked-session gaps remain as listed
  above. The wider translation and workspace updates remain pending.

The frozen root and mobile installs passed. Focused mobile tests passed
255 cases per platform configuration and the shared package tests passed
245 cases. Ten host test files passed on SQLite. The iOS composer harness
passed. Fixtures covered saved and first reads, scope changes, refused
host operations, and interrupted share and queue edits. The type check
reported the same 63 mobile diagnostics as before the import and the
same client-core `device-upstream.ts` error as clean captured main.
Expo exported production Hermes bundles for iOS and Android and both
identifiers are `sh.solus.mobile`. Device interaction and Android native
compilation were outside this check.

### Second pass on the same mobile source

Prepared against Solus main `4fd6f60be53033d71d42c46a41d4a74431875ad7`.
Public T3 main was `c2710378c804ce166eb45f1f43b4b654fd7a8b7f`.
The source paths are identical to the tested revision
`0353e276be35d8ab1a84d0d009db8c5bb7388cdd`. The full comparison base stays at
`620cf4770d992d642f822a13dc2539c2605a3500`.

- The registered phone and tablet thread route now confirms Stop once
  per target (#45111). The Solus host advertises `stopSessionTurn`, which
  names the current turn or host warm-up and stops it only if that target
  stays current. It uses the same session access and `drive.prompt`
  permission as Stop. A stale confirmation cannot stop the next turn or
  cancel its PR watches. The mobile sheet drops confirmations if the
  account, connection, or active page changes. Older hosts keep their
  existing Stop path. Desktop and web keep their current Stop controls.
- The shared transcript displays answered choices by label (#46704) and
  shows recognizable file names in folded agent message headings (#45981).
  A completed response fork still calls `forkSessionFromResponse` under
  the selected host scope. The upstream page guard (#46932) prevents a
  delayed fork from displacing a conversation the user opened. The shared
  workspace selection starts opening the fork when the user is still there.
- The PR list and registered author search sheet use the shared filter
  parser and filter change handler (#43968, #47460). A menu author can
  replace typed `author:`, and typed and selected labels both apply.
  The existing scopes, project filter, paging, and `prListProjects`
  operation still supply the rows. The issue list keeps its scoped result
  and recognizes a selected issue URL without an explicit host (#46261).
- Review comments keep their line ranges across diff hunks (#47431).
  The registered review uses T3's shared diff excerpt parser and the
  existing Solus prompt format. The selected host still supplies the
  authorized diff. The native file preview uses the shared extension
  lookup, so uppercase extensions retain syntax highlighting (#46844).
- Solus test fixtures now supply the root navigation and native view
  mocks needed by the existing file preview tests.

A wider merge candidate combined incompatible runtime and screen types.
It produced 431 mobile diagnostics against 63 on captured main. The
translation major upgrade, wider runtime changes, cross-project move, and
other adapter gaps listed above remain pending. A session move still needs
a typed host operation equivalent to `threads.moveWorkspace` in
`ThreadRouteScreen`. The response fork RPC still chooses the saved title
on the host and does not take the localized default title from #46840.

Frozen root and mobile installs passed. Focused mobile tests passed 217
cases in each platform configuration, plus 34 shared package cases and nine
host test files on SQLite. The stale Stop regression failed on captured main
and passed with the new guard. Two other cases in the wider host Stop suite
failed on both revisions. Mobile type checks reported the same 63
diagnostics as captured main. Production Expo exported both Hermes bundles
as `sh.solus.mobile`. This pass used fixtures and bundle exports.

### Reconnect, links, and file previews

Prepared against Solus main `b234d5142cd5b0edd97fb6a7a7eccd7fc6193c4b`.
Tested the changes against public T3 main
`ca36afaeb1d1045806910c549291b2e51b24cc88`. The full comparison base stays
at `620cf4770d992d642f822a13dc2539c2605a3500`. The four source paths
changed since `0353e276be35d8ab1a84d0d009db8c5bb7388cdd` are included.

- Android phones and tablets give the preferred saved host route the full
  health-check deadline (#46848). The Expo platform passes the preference
  to Solus's shared `HostLink` and `chooseRoute`. Checks run together,
  and a lower-priority route can take over when the preferred one fails
  or reaches the deadline. The existing route proof still precedes any
  credential. iOS, desktop, and web keep the short grace. Solus checks
  again on wake and keeps its existing hold on a route whose health
  endpoint answered but whose socket failed.
- The shared link handler in chats and linked items rejects a late issue
  or PR lookup after a newer tap (#47467). The Solus adapter also rejects
  a reply after the account or connection scope changes. The registered
  Issue and PullRequest routes keep their existing tracker and PR
  queries. The PR gallery keeps an attachment's supplied label
  (caption part of #44042), and the selected host still signs its media.
- The shared CSV parser keeps commas in semicolon-delimited fields and
  uses the completeness of the input (#45187). Checkout files,
  attachments, and ZIP entries use the same parser. The mounted file
  route still reads `readProjectFile`; the attachment and ZIP views read
  their authorized asset. Git branch search keeps non-ASCII whitespace
  (#46205). Both layouts use `usePaginatedBranches` and the selected
  checkout's `worktreeBranches` snapshot. The checkout write and
  confirmation are unchanged.
- The session list and command palette match quoted phrases in titles
  whose accents use decomposed characters (#47534).

No dependency versions changed. The wider translation and runtime merge,
host-side branch paging, cross-project moves, and linked-session contracts
remain pending. Extensionless PR media still needs classification from a
scoped content-type reply. Binary checkout text also still needs the
authorized fallback documented above.

Frozen installs, focused tests (207 cases on each platform configuration,
62 shared cases, and nine host suites), and the production Hermes exports
passed. Android and iOS both use `sh.solus.mobile`. The mobile type check
reported the same 63 diagnostics as captured main. No device interaction
was part of this pass.

## Session workspace moves and recovery

Session workspace moves follow T3 Code #47234. The thread menu and command
palette open the native workspace sheet. Recovery uses the same local folder
picker that adds a project, fixed to the session's host. The Solus host checks
the folder and moves only the session. A missing project folder therefore
offers **Choose a replacement folder** in place of the upstream action that
repoints the whole project.

The native move sheet also has the project name and folder path search from
[T3 web #50363](https://github.com/pingdotgg/t3code/pull/50363). The maintainer
approved this addition for phone and tablet.

## Cards of another person's turn

Approved Solus difference (maintainer, 2026-12-02; `docs/plans/provider-terms-compliance.md` decisions 3 and 4). Upstream T3 has one person per thread. In Solus a turn runs on the login of the person who started it, and only that person answers its permission and question cards. The request event names that person (`turnAuthor`); the rule is `requestWaitsOn` in `solus-core/features/conversation/lib/turn-author.ts`, with the reader's id from the host's `serverInfo.user`.

- A permission or a standard question of another person's turn does not go to T3's approval card or pending input card. It shows in the Solus request panel (`RequestPanels` in `src/solus/RequestCards.tsx`) with "Waiting for <first name>" and **Remind <first name>** (`sessionRequestRemind`) in place of the answer controls. So the composer stays open, and the reader's text never declines that card.
- A Solus card in the transcript (secret, Add machine, Sign in, cloud machine, continue on another host) keeps its layout, without its controls, and shows the same line and button.
- While another person's turn runs, the composer says "Send to queue after <first name>'s turn", offers no steer, and sends with the queue mode: the host queues the message and runs it after that turn on the reader's own login. The reader's own turn keeps T3's steer wording. Whose turn runs is the author of the latest prompt (`latestTurnAuthor` in the transcript model).

## Mobile host adapters and native Markdown

Compared with public T3 Code `f3e5eaed8c8c7bee90bbb2bfc48721d0c050cda4`
and prepared against Solus main `b4e42d44061f2ca5abb633d2fc561a2da7577da6`.
The full comparison base remains `620cf4770d992d642f822a13dc2539c2605a3500`.

- The registered checkout picker and draft route use the shared
  `usePaginatedBranches` state on phone and tablet. The Solus adapter passes
  its query, ref kind, page size, and cursor to `gitBranchPage`. The host
  checks Git read access and filters the selected checkout before sending a
  page. An older host still supplies the cached `worktreeBranches` snapshot.
  Branch selection keeps the existing host checkout and confirmation.
- A queued draft keeps the editor text and its context records with the
  attachment IDs in the send outbox, queue snapshot, and host run ledger.
  `beginHostQueuedRunEdit` restores that editor state. The shared
  `keptQueuedEditAttachments` and `resolveQueuedEditPayload` remove a file
  when its last inline chip is removed, keep other files with the same name,
  and leave images attached when their chips are removed. The selected host
  still checks the queue revision in `sessionQueueChange`. Older entries
  without editor context keep the separate attachment controls.
- The registered issue and PR detail routes call the same scoped
  `linkedSessions` query. The issue route uses the canonical task ID from
  the detail response, including for issue URLs. The PR route uses the
  canonical PR URL. The host reads active links and applies session visibility
  before sending local session metadata and the caller's archive state.
  A session on another runner needs that runner's own route. The shared
  `visibleLinkedThreads` filter and `useOpenThread` action reuse the
  originating session screen when it is the nearest session on the stack
  (#46702). The query drops replies from an earlier account or connection.
- The native Markdown dependency uses the upstream `1.2.0-t3.20-f770272a`
  archive from `fda9e005ca` (#44813). Unparsed inline math wraps as text in
  the existing native renderer on iOS and Android.

The frozen root and mobile installs passed. Focused tests passed 56 cases
in each mobile platform configuration and four host suites on SQLite.
Fixtures covered warm reads, a late response after an account change,
revoked session access, and queued attachment edits after restart.
The mobile, server, and client-core type checks, lint, and the server
module boundary test reported the same diagnostics as the clean base.
The production Expo exports use `sh.solus.mobile` on iOS and Android.

Personal hosts use direct pairing or a network address. Add over SSH keeps the forward on the host that ran SSH. Outside-app setup uses the addresses that the host reports.


## Recent thread searches and preview attachments

This pending partial import uses public T3 Code
`2d5730fe152755ac0e52187bf9a53e77e1f832ee` (#45130) and
`5113a69098310617f87dc6341e86309ab465865e` (#47797), checked at public main
`1ffdd918902576297542f9a6b42213d956290a2d`. The full comparison base stays at
`620cf4770d992d642f822a13dc2539c2605a3500`.

- Phone Home and the tablet session sidebar use `useThreadSearchHistory`
  and the shared T3 query history normalization. The existing search fields,
  filters, and result handlers still run the search. Submit, clear the
  field, close search, or open a result to keep a recent query. A person can
  recall a query or clear the history from the toolbar menu. The device
  keeps up to ten queries for each Solus account and organization. A menu
  left open during a scope change cannot recall or save the old query.
- On Android phones and tablets, the registered thread route passes the
  composer attachment action from `useThreadScreenData` through
  `ThreadDetailScreen` and `ThreadFeed` to the image, video, and PDF previews.
  The shared `useMediaActions` loads the selected file on demand. The
  signed `assetCreateUrl` read and the Solus composer upload registry
  (`attachUpload` or `attachUploadToken`) handle permissions, progress, and
  retries. The current account, connection, and draft must still match when
  the read returns. The composer blocks a queued edit save while the draft
  operation is pending. The save uses the existing `sessionQueueChange`
  revision check.
- Android file previews require the host capability `attachUpload`. Images
  also use the composer action from the native viewer on Android and iOS.
  The selected image is added once and the preview stays open.

Seven focused tests passed, including a saved search, a scope change, a
canceled preview read, a retry, and a scoped upload request. The frozen root
install passed. Scoped lint reported the same diagnostics as the initial
checkout. Mobile type checking had existing failures outside the new code.

Expo verified `sh.solus.mobile` for iOS and Android and produced both Hermes
bundles with the Metro configuration from captured main
`a25c629c10008c63693b34511cfb852ca5163c9d`. The current checkout's local Metro
change fails to resolve `@t3tools/shared/themePalettes` in both exports. The
mobile frozen install fails on the unchanged PDF patch hash in both the
primary checkout and a clean copy of captured main. These checks leave the
partial import pending.

New session placement follows the uptime rule from
[T3 Code #49772](https://github.com/pingdotgg/t3code/pull/49772).
Mobile uses the Solus host resource RPC and the same scheduler as desktop and
web. It checks the person's host preferences when choosing a machine for a
fresh task. An explicit environment, branch, or saved draft keeps its host.

The native Issues assignee filter uses the debounced person search from [T3 Code #50581](https://github.com/pingdotgg/t3code/pull/50581). The Solus adapter keeps label searches separate and maps Jira account IDs to the filter's login field.
