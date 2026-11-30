# Session row layout

A person chooses which items a session row shows, on which line, and in which
order. The design follows T3 Code PR
[#42576](https://github.com/pingdotgg/t3code/pull/42576) ("customizable
sidebar thread rows").

## Vocabulary

- **Row layout**: the items of a full session row on its top, middle, and
  bottom lines, in order, and the hidden items.
- **Item**: one thing a row can show. Ids are stored, so an id never changes.
- **Form**: one look of an item. The title is `truncate` (one line) or `wrap`
  (up to two lines). The host and the branch are `wide` (icon and name) or
  `compact` (icon only).
- **Spacer**: flexible empty space. A layout can have several. A spacer moved
  to Hidden is removed.
- **Row height**: *Fit each session* folds a line that has nothing to show for
  a session. *Same height* keeps every line that has items, so all rows match.

## Desktop and web

The layout is the synced personal setting `sidebarRowLayout`
(`packages/contracts/src/settings.ts`), like `sidebarPlaces`. It follows the
person to each host and, with sync on, to each client.

- Stored sparsely as `{ top, middle, bottom, hidden, sameHeight }`, each line
  a list of `id` or `id:form`. The default layout saves as `{}`, so a person
  who never edits it keeps the row as it was, and a later default reaches them.
- An item that a stored layout does not name takes its default line, so a new
  item shows up. A token this client does not know stays stored on its line,
  so an older client never erases a newer client's choice.
- Items: session title, status and time, project icon, project name, owner
  (shared sessions only), host, branch, pull request, started sessions, and
  spacers. The optional Provider item shows the current provider and up to two
  distinct earlier provider logos, in order, when the host has the session
  lineage. The title and the status cannot be hidden: the status slot holds the
  row's mark and its hover actions.
- The default is the row before the layout existed: the project icon, project
  name, owner, host, a spacer, and the status on the top line; the title, the
  pull request, and the started sessions below it. Branch and Provider start hidden.
- An item with nothing to state for a session (no pull request, no owner) is
  left out, with its `·` divider. Then a line folds away when it has nothing
  left but spacers, unless it holds the title or the status, or Same height is
  on.
- Pins, folder rows, and the Snoozed and Completed shelves keep their one-line
  row in its fixed order. They leave out the items the layout hides.

The model is `components/session/lib/sidebar-row-layout.ts`. `SessionSidebar`
resolves the layout once (`sidebarRowLayoutOf` returns the same object while
the stored value is the same), so a settings refresh with an equal value does
not redraw each row. `sidebarRowHeightHint` gives the list the
`contain-intrinsic-size` of a full row on the person's layout.

**Settings → Appearance → Session rows → Customize** opens the editor in the
row: a preview of real `SidebarRow`s on sample sessions (drag its edge to try
another sidebar width), the four lanes, the forms, Row height, and Add spacer.
Drag a chip with a mouse, pen, or finger. With a chip focused, the arrow keys
move it (left and right on its line, up and down to another line) and Delete
hides it. Escape cancels a drag and leaves Settings open. Reset returns to `{}`.

## Mobile

Mobile follows the upstream import: the device preference `threadRowLayout`
(`apps/mobile/src/persistence/mobile-preferences.ts`) with T3's mobile default,
edited in **Settings → Session rows**. The session list on a phone and the
items it can show differ from the desktop sidebar, so a layout made for one
does not fit the other; each surface keeps its own, as upstream does. See
`apps/mobile/UPSTREAM.md` for the Solus differences.

## Limits

- A very crowded line squeezes its items rather than wrapping them.
- A wrapping title under *Fit each session* makes the size hint one line short
  for a row that has not painted yet.
