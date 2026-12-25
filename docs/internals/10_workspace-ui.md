# Workspace UI

Adapted from T3 Code's internal docs (MIT).

Desktop and web render the same Svelte 5 workspace in
[`packages/workspace-ui`](../../packages/workspace-ui). Its
[guide](../../packages/workspace-ui/CLAUDE.md) holds the renderer rules: feature folders, stores
and the `contexts/` barrel, shadcn-svelte primitives, tailwind-merge traps, container widths, and
transcript performance. This page covers what sits around those rules.

## Primitives

Controls come from [`components/ui`](../../packages/workspace-ui/src/components/ui), and those
components own their look. Pick a `variant` or `size`. A look that belongs to one feature stays in
that feature's component, not in `components/ui`. The guide says which folders are stock
shadcn-svelte and which are ours.

A primitive imports the context module it needs, never the `contexts` barrel. Other surfaces, such
as the Solus Cloud console, use the primitives, and the barrel would pull every store and page of
the app into their build. Lint rejects the barrel import under `components/ui`
([`.oxlintrc.json`](../../.oxlintrc.json)).

## Styles and theme tokens

Style with Tailwind classes in the component that renders the element. Both apps import
[`index.css`](../../packages/workspace-ui/src/index.css), which loads Tailwind and
[`workspace.css`](../../packages/workspace-ui/src/workspace.css). Rendered Markdown is styled by
[`prose.css`](../../packages/workspace-ui/src/prose.css).

Colors pass through three layers in `workspace.css`:

1. `--solus-*` tokens are the palette, set on `:root` and again under `.dark`.
2. The shadcn variables (`--background`, `--primary`, `--accent`, …) are defined from them.
3. `@theme inline` maps those to Tailwind colors, so `bg-primary` follows the palette.

A color that should follow the appearance or a person's theme reads a token. A literal hex value
follows neither.

Appearance is a class on `<html>`: `dark` or `light`. `dark:` utilities follow that class, not the
OS setting. [`applyTheme`](../../packages/workspace-ui/src/contexts/app/settings-display.ts) sets
it at runtime. The desktop and web `index.html` files set it before the bundle loads, so the first
paint is not the wrong appearance. Font and size preferences are written as `--solus-*` variables
on `<html>` by the same module.

## Theme CSS is a public contract

People, and agents through `solus_theme_update`, can restyle desktop and web with theme CSS. It is
applied as an adopted stylesheet after the app's own
([`theme-css.ts`](../../packages/workspace-ui/src/contexts/app/theme-css.ts)), and it may not load
files: a `url()` can send what is on screen to another host.

The agent guide in [`contracts/theme-css.ts`](../../packages/contracts/src/theme-css.ts) promises
two things: the color tokens it lists, and the `data-slot` selectors it lists. Saved themes depend
on both. Renaming a listed token or dropping a listed `data-slot` breaks them silently, so change
the list in the same change and treat it like an API.

## Session windows

On desktop, a session can open in its own window ([user guide](../user/session-windows.md)). The
window is an `about:blank` popup that the main page draws into
([`session-windows.svelte.ts`](../../packages/workspace-ui/src/contexts/workspace/session-windows/session-windows.svelte.ts)).
It is not a second client. [`SessionWindowMount`](../../packages/workspace-ui/src/components/session-window/SessionWindowMount.svelte)
mounts the window's root with the main page's contexts, so it shares the page's host
connections, stores, and drafts. The main window shows a placeholder for that session, so a
session has one conversation view.

A session window shows the chat, Files, Changes, and a terminal. Those panes are its own
(`WindowPanes`), not the main window's. When a session window has focus, workspace commands that
open files or a diff go to its panes. Other routes change the main window, and a click or shortcut
in a session window that does so brings the main window to the front
([`reveal-main-window.svelte.ts`](../../packages/workspace-ui/src/components/session-window/lib/reveal-main-window.svelte.ts)).

It is desktop only. All code runs in the main page, and Chromium throttles a page that is hidden
or covered, which would stall every window it draws. The main process turns background throttling
off for the main window while any session window is open
([`session-windows.ts`](../../apps/desktop/src/main/session-windows.ts)). A browser has no such
switch.

The code runs in one window and the nodes live in another:

- [`session-window-document.ts`](../../packages/workspace-ui/src/contexts/workspace/session-windows/session-window-document.ts)
  copies the main `<head>` styles, the `<html>` attributes, and the theme CSS into the window and
  keeps them in sync. Put runtime styling on the main `<html>` or `<head>`, or the window misses
  it.
- The same file makes the window's `Node`, `Event`, `Range`, `Selection`, `Blob`, `DataTransfer`,
  and `FileList` inherit from the main window's, so `instanceof` checks work there. Code that
  checks another browser type against a node or event from a session window fails.
- The globals `window` and `document` are the main window's. Code a session window can show
  reads its window from `getOwnerWindow()` or `ownerWindowOf(node)`
  ([`owner-window.ts`](../../packages/workspace-ui/src/lib/owner-window.ts)). A listener that must
  cover every window installs through `onEveryDocument`.
- [`SessionWindowRoot`](../../packages/workspace-ui/src/components/session-window/SessionWindowRoot.svelte)
  points bits-ui portals and the popover layer at the window's own document, and toasts there
  while it has focus. A portal or overlay that targets `document.body`
  opens in the main window.
- Each session window has its own keybindings context. Only the shortcuts it forwards reach the
  main window's dispatcher.
- The shell context of a session window answers window sizes from the popup
  ([`session-window-shell.svelte.ts`](../../packages/workspace-ui/src/contexts/workspace/session-windows/session-window-shell.svelte.ts)).
- Session windows are created without `<webview>` support, so the browser surface stays in the
  main window.

## Enforcement

`bun run check <paths>` runs the checks behind the guide's rules: lint (including
`solus/no-tailwind-class-variables` in [`tools/oxlint`](../../tools/oxlint/solus/rules)), the
layout checker ([`check-layout-discipline.ts`](../../scripts/check-layout-discipline.ts)), and the
surface boundary ([`check-surface-boundary.ts`](../../scripts/check-surface-boundary.ts)). The
guide explains what each one rejects.
