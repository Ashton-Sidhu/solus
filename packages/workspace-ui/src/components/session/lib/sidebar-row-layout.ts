import type { PersonalSettings } from '@solus/contracts/settings'

/**
 * The layout of a session row in the session sidebar (docs/plans/sidebar-row-layout.md):
 * which items sit on the row's top, middle, and bottom lines, in which order,
 * and which are hidden. It is the synced personal setting `sidebarRowLayout`.
 * An empty layout is the default row, so a person who never changes it keeps
 * the row as it was, and a later change to the default still reaches them.
 */

export type StoredSidebarRowLayout = PersonalSettings['sidebarRowLayout']

export const SIDEBAR_ROW_LINES = ['top', 'middle', 'bottom', 'hidden'] as const
export type SidebarRowLine = (typeof SIDEBAR_ROW_LINES)[number]
export type SidebarRowVisibleLine = Exclude<SidebarRowLine, 'hidden'>
export const SIDEBAR_ROW_VISIBLE_LINES = ['top', 'middle', 'bottom'] as const satisfies readonly SidebarRowVisibleLine[]

// Ids are stored in personal settings: never rename one.
export const SIDEBAR_ROW_ITEMS = [
  { id: 'title', label: 'Session title' },
  { id: 'status', label: 'Status and time' },
  { id: 'projectIcon', label: 'Project icon' },
  { id: 'projectName', label: 'Project name' },
  { id: 'owner', label: 'Owner' },
  { id: 'host', label: 'Host' },
  { id: 'branch', label: 'Branch' },
  { id: 'pullRequest', label: 'Pull request' },
  { id: 'startedSessions', label: 'Started sessions' },
  { id: 'provider', label: 'Provider' },
  { id: 'spacer', label: 'Spacer' },
] as const

export type SidebarRowItemId = (typeof SIDEBAR_ROW_ITEMS)[number]['id']
/** wide: icon and name. compact: icon only. truncate: one line. wrap: up to two lines. */
export type SidebarRowItemForm = 'wide' | 'compact' | 'truncate' | 'wrap'

const TITLE_FORMS: readonly SidebarRowItemForm[] = ['truncate', 'wrap']
const MARK_FORMS: readonly SidebarRowItemForm[] = ['wide', 'compact']

/** The forms of an item with more than one look, default first; empty for the others. */
export function sidebarRowItemForms(id: SidebarRowItemId): readonly SidebarRowItemForm[] {
  if (id === 'title') return TITLE_FORMS
  if (id === 'host' || id === 'branch') return MARK_FORMS
  return []
}

/** The title names the row, and the status slot holds the row's mark and its
 *  hover actions: neither can be hidden. */
export function canHideSidebarRowItem(id: SidebarRowItemId): boolean {
  return id !== 'title' && id !== 'status'
}

export interface SidebarRowToken {
  readonly id: SidebarRowItemId
  readonly form: SidebarRowItemForm | null
  /** Unique in a layout, so two spacers can be told apart. */
  readonly key: string
}

export interface SidebarRowLayout {
  readonly top: readonly SidebarRowToken[]
  readonly middle: readonly SidebarRowToken[]
  readonly bottom: readonly SidebarRowToken[]
  readonly hidden: readonly SidebarRowToken[]
  /** Keep every line that has items, so every row has the same height. Off,
   *  a line with nothing to show for a session folds away. */
  readonly sameHeight: boolean
  /** Stored tokens this client does not know, kept on their line so a save
   *  here never erases a newer client's choice. */
  readonly foreign: Readonly<Record<SidebarRowLine, readonly string[]>>
}

/** The tokens of each line, hidden included, while a layout is built. */
interface SidebarRowTokenLines {
  top: SidebarRowToken[]
  middle: SidebarRowToken[]
  bottom: SidebarRowToken[]
  hidden: SidebarRowToken[]
}

/** The stored text of each line. */
interface SidebarRowStoredLines {
  top: string[]
  middle: string[]
  bottom: string[]
  hidden: string[]
}

// The row as it was before its layout could change. Stored as `id` or `id:form`.
const DEFAULT_LINES = {
  top: ['projectIcon', 'projectName', 'owner', 'host:wide', 'spacer', 'status'],
  middle: ['title:truncate', 'pullRequest', 'startedSessions'],
  bottom: [],
  hidden: ['branch:wide', 'provider'],
} satisfies Readonly<Record<SidebarRowLine, readonly string[]>>

const ITEM_IDS = new Set<string>(SIDEBAR_ROW_ITEMS.map((item) => item.id))

function isItemId(id: string): id is SidebarRowItemId {
  return ITEM_IDS.has(id)
}

function parseToken(stored: string): Omit<SidebarRowToken, 'key'> | null {
  const [id = '', form] = stored.split(':')
  if (!isItemId(id)) return null
  const forms = sidebarRowItemForms(id)
  return { id, form: forms.length === 0 ? null : (forms.find((candidate) => candidate === form) ?? forms[0]) }
}

function hasStoredLines(stored: StoredSidebarRowLayout): boolean {
  return SIDEBAR_ROW_LINES.some((line) => (stored[line]?.length ?? 0) > 0)
}

export function resolveSidebarRowLayout(stored: StoredSidebarRowLayout): SidebarRowLayout {
  const lines: SidebarRowTokenLines = { top: [], middle: [], bottom: [], hidden: [] }
  const foreign: SidebarRowStoredLines = { top: [], middle: [], bottom: [], hidden: [] }
  const placed = new Set<SidebarRowItemId>()
  let spacers = 0
  const place = (line: SidebarRowLine, token: Omit<SidebarRowToken, 'key'>) => {
    if (token.id === 'spacer') {
      if (line !== 'hidden') lines[line].push({ ...token, key: `spacer-${spacers++}` })
      return
    }
    if (placed.has(token.id)) return
    placed.add(token.id)
    const shownLine = line === 'hidden' && !canHideSidebarRowItem(token.id) ? (token.id === 'title' ? 'middle' : 'top') : line
    lines[shownLine].push({ ...token, key: token.id })
  }
  const source = hasStoredLines(stored) ? stored : DEFAULT_LINES
  for (const line of SIDEBAR_ROW_LINES) {
    for (const value of source[line] ?? []) {
      const token = parseToken(value)
      if (token) place(line, token)
      else foreign[line].push(value)
    }
  }
  // An item the stored layout never names, such as one added later, takes its default line.
  for (const line of SIDEBAR_ROW_LINES) {
    for (const value of DEFAULT_LINES[line]) {
      const token = parseToken(value)
      if (token && token.id !== 'spacer') place(line, token)
    }
  }
  return { ...lines, sameHeight: stored.sameHeight === true, foreign }
}

export const DEFAULT_SIDEBAR_ROW_LAYOUT = resolveSidebarRowLayout({})

const tokenText = (token: SidebarRowToken) => (token.form ? `${token.id}:${token.form}` : token.id)

function linesOf(layout: SidebarRowLayout): SidebarRowStoredLines {
  return {
    top: layout.top.map(tokenText),
    middle: layout.middle.map(tokenText),
    bottom: layout.bottom.map(tokenText),
    hidden: layout.hidden.map(tokenText),
  }
}

export function isDefaultSidebarRowLayout(layout: SidebarRowLayout): boolean {
  if (layout.sameHeight) return false
  const lines = linesOf(layout)
  const expected = linesOf(DEFAULT_SIDEBAR_ROW_LAYOUT)
  return SIDEBAR_ROW_LINES.every((line) => layout.foreign[line].length === 0 && lines[line].join() === expected[line].join())
}

/** What to save. The default layout saves as `{}`. */
export function storedSidebarRowLayout(layout: SidebarRowLayout): StoredSidebarRowLayout {
  if (isDefaultSidebarRowLayout(layout)) return {}
  const lines = linesOf(layout)
  const stored: StoredSidebarRowLayout = {
    top: [...lines.top, ...layout.foreign.top],
    middle: [...lines.middle, ...layout.foreign.middle],
    bottom: [...lines.bottom, ...layout.foreign.bottom],
    hidden: [...lines.hidden, ...layout.foreign.hidden],
  }
  return layout.sameHeight ? { ...stored, sameHeight: true } : stored
}

let cachedKey: string | null = null
let cachedLayout = DEFAULT_SIDEBAR_ROW_LAYOUT

/**
 * The layout of a stored value, the same object while the value is the same.
 * Every row reads it, so a settings refresh that rewrites an equal value must
 * not hand each row a new layout and redraw the whole list.
 */
export function sidebarRowLayoutOf(stored: StoredSidebarRowLayout): SidebarRowLayout {
  const key = JSON.stringify(stored)
  if (key !== cachedKey) {
    cachedKey = key
    cachedLayout = resolveSidebarRowLayout(stored)
  }
  return cachedLayout
}

export function findSidebarRowToken(layout: SidebarRowLayout, key: string): { line: SidebarRowLine; index: number; token: SidebarRowToken } | null {
  for (const line of SIDEBAR_ROW_LINES) {
    const index = layout[line].findIndex((token) => token.key === key)
    if (index !== -1) return { line, index, token: layout[line][index] }
  }
  return null
}

function withLines(layout: SidebarRowLayout, map: (tokens: readonly SidebarRowToken[]) => SidebarRowToken[]) {
  return {
    ...layout,
    top: map(layout.top),
    middle: map(layout.middle),
    bottom: map(layout.bottom),
    hidden: map(layout.hidden),
  }
}

/**
 * The layout after the token `key` moves to `index` of `line`. An index past
 * the end appends. A spacer moved to hidden is removed. The title and the
 * status do not move to hidden.
 */
export function moveSidebarRowToken(layout: SidebarRowLayout, key: string, line: SidebarRowLine, index: number): SidebarRowLayout {
  const found = findSidebarRowToken(layout, key)
  if (!found) return layout
  if (line === 'hidden' && !canHideSidebarRowItem(found.token.id)) return layout
  const next = withLines(layout, (tokens) => tokens.filter((token) => token.key !== key))
  if (found.token.id === 'spacer' && line === 'hidden') return next
  next[line].splice(Math.max(0, Math.min(index, next[line].length)), 0, found.token)
  return next
}

export type SidebarRowMoveDirection = 'left' | 'right' | 'up' | 'down'

/**
 * A keyboard move: left and right go one place along the line, up and down go
 * to the line above or below at the same place. Null when the token cannot
 * move that way.
 */
export function stepSidebarRowToken(layout: SidebarRowLayout, key: string, direction: SidebarRowMoveDirection): SidebarRowLayout | null {
  const found = findSidebarRowToken(layout, key)
  if (!found) return null
  if (direction === 'left' || direction === 'right') {
    const index = found.index + (direction === 'left' ? -1 : 1)
    if (index < 0 || index >= layout[found.line].length) return null
    return moveSidebarRowToken(layout, key, found.line, index)
  }
  const lineIndex = SIDEBAR_ROW_LINES.indexOf(found.line) + (direction === 'up' ? -1 : 1)
  const line = SIDEBAR_ROW_LINES[lineIndex]
  if (!line || (line === 'hidden' && !canHideSidebarRowItem(found.token.id))) return null
  return moveSidebarRowToken(layout, key, line, found.index)
}

export function setSidebarRowTokenForm(layout: SidebarRowLayout, key: string, form: SidebarRowItemForm): SidebarRowLayout {
  return withLines(layout, (tokens) =>
    tokens.map((token) => (token.key === key && sidebarRowItemForms(token.id).includes(form) ? { ...token, form } : token)),
  )
}

export function setSidebarRowSameHeight(layout: SidebarRowLayout, sameHeight: boolean): SidebarRowLayout {
  return { ...layout, sameHeight }
}

export interface SidebarRowSpacerInsert {
  readonly layout: SidebarRowLayout
  /** The new spacer's key, to focus its chip. */
  readonly key: string
}

export function insertSidebarRowSpacer(layout: SidebarRowLayout, line: SidebarRowVisibleLine): SidebarRowSpacerInsert {
  const used = new Set(SIDEBAR_ROW_LINES.flatMap((name) => layout[name].map((token) => token.key)))
  let n = 0
  while (used.has(`spacer-${n}`)) n++
  const key = `spacer-${n}`
  const next = withLines(layout, (tokens) => [...tokens])
  next[line].push({ id: 'spacer', form: null, key })
  return { layout: next, key }
}

export function sidebarRowTokenOf(layout: SidebarRowLayout, id: SidebarRowItemId): SidebarRowToken | null {
  for (const line of SIDEBAR_ROW_LINES) {
    const token = layout[line].find((candidate) => candidate.id === id)
    if (token) return token
  }
  return null
}

export function isSidebarRowItemShown(layout: SidebarRowLayout, id: SidebarRowItemId): boolean {
  return !layout.hidden.some((token) => token.id === id)
}

// ─── One row ───

/** One item a row draws, with whether a `·` divides it from the context item before it. */
export interface SidebarRowCell {
  readonly token: SidebarRowToken
  readonly separated: boolean
}

/** The line a cell is on and its cells, for each line that shows. */
export type SidebarRowLines = ReadonlyArray<{ readonly line: SidebarRowVisibleLine; readonly cells: readonly SidebarRowCell[] }>

const CONTEXT_TEXT = new Set<SidebarRowItemId>(['projectName', 'owner', 'host', 'branch'])

/**
 * The lines one row draws. An item with nothing to state for the row, such as
 * a pull request on a row without one, is left out. A line then folds away
 * when it has nothing left but spacers, unless it holds the title or the
 * status (the row's mark and its actions), or the layout keeps every line
 * that has items.
 */
export function resolveSidebarRowLines(layout: SidebarRowLayout, hasContent: (id: SidebarRowItemId) => boolean): SidebarRowLines {
  const lines: Array<{ line: SidebarRowVisibleLine; cells: SidebarRowCell[] }> = []
  for (const line of SIDEBAR_ROW_VISIBLE_LINES) {
    const tokens = layout[line]
    if (tokens.length === 0) continue
    const cells: SidebarRowCell[] = []
    let previous: SidebarRowItemId | null = null
    let holdsContent = false
    for (const token of tokens) {
      if (token.id === 'spacer') {
        cells.push({ token, separated: false })
        continue
      }
      if (!hasContent(token.id)) continue
      holdsContent = true
      const separated = CONTEXT_TEXT.has(token.id) && token.id !== 'projectName' && previous !== null && CONTEXT_TEXT.has(previous)
      cells.push({ token, separated })
      previous = token.id
    }
    if (holdsContent || layout.sameHeight) lines.push({ line, cells })
  }
  return lines
}

/** px. Matches the row: 8px above and below, 19px lines, 8px between them. */
const ROW_PADDING = 16
const LINE_HEIGHT = 19
const LINE_GAP = 8

/** Items every row has something to show for. */
const ALWAYS_SHOWN = new Set<SidebarRowItemId>(['title', 'status', 'projectIcon', 'projectName'])

/**
 * The height of a full row on this layout, for the list's size hint of a row
 * it has not painted. Exact for most rows; a row that folds a line, or a title
 * that wraps when every row does not reserve the second line, differs.
 */
export function sidebarRowHeightHint(layout: SidebarRowLayout): number {
  const lines = SIDEBAR_ROW_VISIBLE_LINES.filter((line) =>
    layout[line].some((token) => ALWAYS_SHOWN.has(token.id)) || (layout.sameHeight && layout[line].length > 0),
  ).length
  const title = sidebarRowTokenOf(layout, 'title')
  const wrapLine = layout.sameHeight && title?.form === 'wrap' ? LINE_HEIGHT : 0
  return ROW_PADDING + lines * LINE_HEIGHT + Math.max(0, lines - 1) * LINE_GAP + wrapLine
}

// ─── The editor ───

export interface ChipBox {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/**
 * The gap of a line's chips that a pointer at (x, y) points into: the count of
 * chips that come before it in reading order. Chips wrap onto several rows.
 */
export function chipInsertionIndex(chips: readonly ChipBox[], x: number, y: number): number {
  return chips.filter((chip) => chip.bottom <= y || (chip.top <= y && (chip.left + chip.right) / 2 < x)).length
}

/**
 * The layout after a drop of `key` into gap `insertion` of `line`, where the
 * gaps count the line's chips with the dragged one still in it.
 */
export function dropSidebarRowToken(layout: SidebarRowLayout, key: string, line: SidebarRowLine, insertion: number): SidebarRowLayout {
  const found = findSidebarRowToken(layout, key)
  if (!found) return layout
  const index = found.line === line && found.index < insertion ? insertion - 1 : insertion
  if (found.line === line && found.index === index) return layout
  return moveSidebarRowToken(layout, key, line, index)
}
