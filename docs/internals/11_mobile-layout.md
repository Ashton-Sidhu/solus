# Mobile layout

Adapted from T3 Code's internal docs (MIT).

The mobile app runs on phones, foldables, tablets, and resizable iPad windows. One rule keeps
that manageable: each layer below makes one decision, and no layer makes another's. A feature
screen does not ask which platform or window width it is on.

## The layers

1. **Router.** The [root stack](../../apps/mobile/src/Stack.tsx) is the layout state: what is
   selected, what is pushed, which sheet is open. Rotating, folding, or resizing renders the same
   stack differently. Nothing remembers which column a page was in. Each route declares what it
   is with a [preset](../../apps/mobile/src/features/layout/route-options.ts) (`pageRoute`,
   `sheetRoute`, `modalRoute`, `immersiveRoute`). The preset owns detents, header appearance, and
   the Android fallback. See [Mobile navigation](./12_mobile-navigation.md).
2. **Workspace shell.** [`features/layout`](../../apps/mobile/src/features/layout/) owns placement
   and widths, from the variant that [`deriveLayout`](../../apps/mobile/src/lib/layout.ts) returns:
   - _Expanded_: sidebar, content, and inspector columns.
   - _Medium_: the sidebar sits beside a list and floats over a page.
   - _Compact_: the sidebar is the root, and pages push.
   - Where the inspector column does not fit, the inspector is a sheet.

   The workspace tabs, dock, and toolbars live in `features/layout/workspace`. Stacks nested in a
   sheet or popover also come from here.

3. **Feature screens.** A screen places content by role. It draws one `AppBar` (or `SheetHeader`
   for a form sheet), renders its page, declares its inspector panes with `<Inspector>`, and asks
   for them with `showInspector()`. The shell decides between column and sheet. Choosing a route,
   a component, header options, or an inset by width or platform here is the bug this structure
   exists to prevent.
4. **Design system.** Every pane, page, sheet, and modal has an `AppBar` with the same props on
   both platforms; a sheet or modal passes `onClose`.
   [`PaneContext`](../../apps/mobile/src/components/ui/Pane.tsx) tells the bar which column it is
   in (`sidebar`, `content`, or `inspector`), so it adds that column's controls, such as the
   sidebar toggle. Where content meets the bar comes from
   [`useBarInset`](../../apps/mobile/src/components/ui/useBarInset.ts), not from safe-area insets
   read in the screen.
5. **Native.** On iPadOS 26 and later, the columns are native split view columns with a stack
   each, through the `react-native-screens` fork's `Split` host. On Android, and on iPads before
   iPadOS 26, the shell draws the same columns in JS from the window and hinge metrics. Android
   never shows the native stack header: `AppBar` hides it and draws its bar in-tree.

Platform branches belong in layers 1, 2, and 4, as `.ios` and `.android` files.

## Traps

- The iOS deployment target is 18 ([`app.config.ts`](../../apps/mobile/app.config.ts)), and
  native columns need iPadOS 26
  ([`NativeWorkspaceColumns.ios.tsx`](../../apps/mobile/src/native/NativeWorkspaceColumns.ios.tsx)).
  Code that looks Android-only in the JS column path is still live on iPads running 18 to 25.
- Android renders `Home` twice: in the sidebar column and as the root of the content stack
  ([`WorkspaceRootScreen.android.tsx`](../../apps/mobile/src/features/layout/workspace/WorkspaceRootScreen.android.tsx)).
  The sidebar copy is never the focused route, so hooks that gate on focus must also accept
  `usePaneRole() === "sidebar"`, as [`useHardwareBack`](../../apps/mobile/src/lib/backHandler.ts)
  does.
- On iOS each inspector pane is a native screen of its own, and only the active one is attached
  ([`inspector-host.tsx`](../../apps/mobile/src/features/layout/inspector-host.tsx)). Each pane
  carries its own native bar, so hide a pane by detaching its screen, not with styles.
- A route opened from the inspector sheet is passed to the sheet's close callback from
  `InspectorSheetContext`
  ([`workspace-inspector-sheet.tsx`](../../apps/mobile/src/features/layout/workspace-inspector-sheet.tsx)),
  so it opens after the sheet has dismissed, not over a sheet that is closing.
