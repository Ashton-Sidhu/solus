# Session row layout

A person chooses which items a session row shows, on which line, and in which
order. The design follows T3 Code PR
[#42576](https://github.com/pingdotgg/t3code/pull/42576) ("customizable
sidebar thread rows").

## Vocabulary

- **Row layout**: the lines of a full session row (one to four, from the
  top), the items on each line in order, and the hidden items.
- **Line**: one line of the row, named by its place from the top: Line 1,
  Line 2, and so on. The editor has a lane for each line and one for Hidden.
- **Item**: one thing a row can show. Ids are stored, so an id never changes.
- **Form**: one look of an item. The title is `truncate` (one line) or `wrap`
  (up to two lines). The branch is `wide` (icon and name) or `compact`
  (icon only). The host is `wide` (*Auto*: icon and name, and the name leaves
  when the sidebar is narrower than 300px), `full` (icon and name at every
  width; the name truncates), or `compact` (icon only).
- **Spacer**: flexible empty space. A layout can have several. A spacer moved
  to Hidden is removed.
- **Row height**: *Fit each session* folds a line that has nothing to show for
  a session. *Same height* keeps every line that has items, so all rows match.

## Desktop and web

The layout is the synced personal setting `sidebarRowLayout`
(`packages/contracts/src/settings.ts`), like `sidebarPlaces`. It follows the
person to each host and, with sync on, to each client.

- Stored sparsely as `{ lines, hidden, sameHeight }`: `lines` is one to four
  lists, one for each line from the top, and each list holds `id` or
  `id:form`. The default layout saves as `{}`, so a person who never edits it
  keeps the row as it was, and a later default reaches them.
- An item that a stored layout does not name takes its default line, or the
  last line when the layout has fewer lines, so a new item shows up. A token
  this client does not know stays stored on its line, so an older client
  never erases a newer client's choice.
- **Lines** sets how many lines a row has, from one to four. A new line starts
  empty. When the count goes down, the items of each line that goes away move
  to the end of the new last line, so no item is lost or hidden.
- Items: session title, status and time, project icon, project name, owner
  (shared sessions only), host, branch, pull request, started sessions,
  provider, and spacers. For a row with one session, Provider shows the current
  provider and up to two distinct earlier provider logos when the host has the
  session lineage. The session list supplies the provider before the conversation opens.
  The title cannot be hidden. Hiding Status and time hides only the time: the
  status mark and the hover actions stay at the end of the top line that
  shows, because they are how a row states its work and is closed.
- The default is the row before the layout existed, on two lines: the project
  icon, project name, owner, host, a spacer, and the status on line 1; the
  title, the pull request, and the started sessions on line 2; the branch and
  the provider hidden.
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

**Settings → Appearance → Session rows → Customize** opens the editor in a
dialog of two floating cards on a soft surface (`SidebarRowLayoutDialog`,
designed in Paper: "Solus — App Manage pages" → "Settings · Session rows",
artboard "floating"), after T3's "Sidebar thread rows" dialog. Under 52rem
the cards stack.

- **Preview** (left card, `SidebarPreview`): a copy of the sidebar at its own
  width and on its own ground, without the places column. The sky over the
  title bar with the Solus mark, the two pinned rows, the session rows, and
  the Working, Snoozed, and Completed shelf headers are the sidebar's real
  components on sample sessions, inert; the search row is a drawn copy. The
  sky opens on the scene the sidebar shows now, and *Dawn* / *Day* / *Dusk* /
  *Night* tries the others in the preview only (Sidebar sky in Appearance is
  the setting). The samples are six sessions (working, input,
  finished, approval, woken from a snooze, quiet); the working one sits under
  Working, as in the sidebar, and the input one is the raised row on screen.
  *One host* / *Several* puts the samples on this device or on several hosts, so the host item shows
  what it does for a person with more than one host. *Randomize* mixes the
  samples' titles, projects, pull requests, and providers. A handle on the
  preview's right edge narrows it down to the sidebar's narrowest width
  (200px), with a label showing the list's width, so the row's width steps
  (the host name at 300px, the status word at 18rem) can be tried. The arrow
  keys move the handle (Shift for bigger steps), Home goes to the narrowest
  width, and End or a double-click fills the card again. These choices are
  the preview's own and are not saved.
- **Layout** (right card): a lane for each line and one for Hidden, Lines
  (a 1–4 radio group), and + Spacer. A chip has a grip, and an item with more than one look (the
  title, the host, the branch) has its form menu on the chip. A spacer is a
  dashed chip that stretches across its lane, as the space does in the row.
- **Row height**: two cards that draw *Fit each session* and *Same height*.
- **Reset** returns to `{}`; **Done** closes. Every change saves at once.

Drag a chip with a mouse, pen, or finger.
While a chip is dragged, the preview shows the row as the drop would leave
it; the lanes keep their places and mark the gap, so the drop target does not
move under the pointer. With a chip focused, the arrow keys move it (left and
right on its line, up and down to another lane) and Delete hides it. Escape
cancels a drag and leaves the dialog open.

## Mobile

Mobile follows the upstream import: the device preference `threadRowLayout`
(`apps/mobile/src/persistence/mobile-preferences.ts`) with T3's mobile default,
edited in **Settings → Session rows**. The session list on a phone and the
items it can show differ from the desktop sidebar, so a layout made for one
does not fit the other; each surface keeps its own, as upstream does. See
`apps/mobile/UPSTREAM.md` for the Solus differences.

The mobile editor follows upstream T3 Code (product decision, 2026-11-30). The
desktop and web additions (one to four lines, a hidden status that keeps its
mark, and the dialog with its sidebar preview) stay on desktop and
web; mobile takes what T3's own mobile editor gains.

## Limits

- A very crowded line squeezes its items rather than wrapping them.
- A wrapping title under *Fit each session* makes the size hint one line short
  for a row that has not painted yet.
