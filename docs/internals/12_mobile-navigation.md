# Mobile navigation

Adapted from T3 Code's internal docs (MIT).

Home, sessions, pull requests, issues, and Settings share the
[root native stack](../../apps/mobile/src/Stack.tsx), so UIKit animates headers within one
navigation controller. With native iPad columns, the sidebar has its own stack. See
[Mobile layout](./11_mobile-layout.md) for how the stack maps to columns, sheets, and panes.

## Selecting versus drilling in

Opening a page has two intents:

- **Select** replaces the workspace's active detail page with
  [`selectWorkspaceDetail`](../../apps/mobile/src/features/layout/workspace/workspace-detail-selection.ts).
  The stack becomes `Home`, the detail, and an optional sheet, and a route already showing that
  detail keeps its key, so it updates in place on phones and in columns.
- **Drill in** pushes a page with `StackActions.push` so Back returns.
  [`useOpenWorkspaceDetail`](../../apps/mobile/src/features/layout/useOpenWorkspaceDetail.ts)
  pushes on iOS and selects on Android.

Do not `navigate` to `Thread` or `PullRequest`: what it does depends on what happens to be on top.

Settings keeps the stack as `Home`, the settings list, and at most one page.
[`openSettings`](../../apps/mobile/src/features/settings/settings-navigation.ts) resets to that
shape instead of pushing, and a settings link does the same.

## Overlay routes

Sheets, modals, and the routes listed in
[`workspace-overlay-routes.ts`](../../apps/mobile/src/features/layout/workspace-overlay-routes.ts)
sit over the workspace. The workspace location (`workspaceLocationFromState` in `Stack.tsx`)
leaves them out, so the columns and the notification state follow the page underneath. A route
whose preset presents it (any `presentation` other than `card`) counts automatically. A route that
is a card on some platform, such as a sheet whose Android fallback is a card, has to be listed.

## Deep links

Each route's `linking` path in `Stack.tsx` is its link. [`App.tsx`](../../apps/mobile/src/App.tsx)
accepts the `solus://`, `solus-dev://`, and `solus-preview://` schemes and filters out links that
belong to Expo, sign-in, and cloud-only pages
([`appLinking.ts`](../../apps/mobile/src/lib/appLinking.ts)).

- Link paths keep T3 names: in `threads/:environmentId/:threadId`, `environmentId` is the host id
  and `threadId` is the session id. Pull request and issue links use `environmentId` the same way.
- A parsed link passes through rewrites before it navigates. A single session, pull request, or
  issue becomes a select, a settings link becomes the settings reset, and a link to a pairing
  form that is already open replaces its params instead of stacking a second form. A link to a
  route that must not stack needs the same treatment.
- `connections/new` opens the pairing sheet. Its `pairingUrl` and `autoConnect` params prefill
  and submit the form only in development builds
  ([`devAutoConnect.ts`](../../apps/mobile/src/features/connection/devAutoConnect.ts)); the
  [run-mobile skill](../../.claude/skills/run-mobile/SKILL.md) pairs this way. A link cannot set
  `routeFor`, which is removed from every pairing link.

## UIKit and `react-native-screens`

Solus uses T3's `react-native-screens` fork unmodified ([deps](../../apps/mobile/deps/README.md)).
Change it through the fork, never with a pnpm patch.

Register scroll views with the native header through
[`NativeScrollViewMarker`](../../apps/mobile/src/native/NativeScrollViewMarker.tsx) or
`NativeScrollView`, not the library's `ScrollViewMarker`. The wrapper applies the scroll-edge
effects the header expects.

## Native media presentations

- iOS presents video with AVKit, documents with Quick Look, and images with our own
  [image viewer](../../apps/mobile/modules/t3-native-controls/ios/T3NativeImageViewer.swift).
- Quick Look gets a copy in a temporary directory, so previewing or sharing cannot change the
  original file.
- Video playback switches the shared audio session to playback. When it finishes, it restores the
  previous configuration only if the session is still the one it set.
