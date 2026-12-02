import { MAX_SIDEBAR_ROW_LINES, type PersonalSettings } from '@solus/contracts/settings'

/**
 * The layout of a session row in the session sidebar (docs/plans/sidebar-row-layout.md):
 * how many lines the row has, which items sit on each line, in which order,
 * and which are hidden. It is the synced personal setting `sidebarRowLayout`.
 * An empty layout is the default row, so a person who never changes it keeps
 * the row as it was, and a later change to the default still reaches them.
 */

export type StoredSidebarRowLayout = PersonalSettings['sidebarRowLayout']

export { MAX_SIDEBAR_ROW_LINES }

/** A lane of the editor: one line of the row, by its index from the top, or the hidden items. */
export type SidebarRowLane = number | 'hidden'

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
/** wide: icon and name (the host's name leaves in a narrow sidebar). full: the
 *  host's icon and name at every width. compact: icon only. truncate: one line.
 *  wrap: up to two lines. Forms are stored: never rename one. */
export type SidebarRowItemForm = 'wide' | 'full' | 'compact' | 'truncate' | 'wrap'

const TITLE_FORMS: readonly SidebarRowItemForm[] = ['truncate', 'wrap']
const HOST_FORMS: readonly SidebarRowItemForm[] = ['wide', 'full', 'compact']
const BRANCH_FORMS: readonly SidebarRowItemForm[] = ['wide', 'compact']

/** The forms of an item with more than one look, default first; empty for the others. */
export function sidebarRowItemForms(id: SidebarRowItemId): readonly SidebarRowItemForm[] {
  if (id === 'title') return TITLE_FORMS
  if (id === 'host') return HOST_FORMS
  if (id === 'branch') return BRANCH_FORMS
  return []
}

/** The title names the row: it cannot be hidden. Hiding the status hides
 *  only its time; the mark and the hover actions stay at the end of the top
 *  line (`resolveSidebarRowLines`). */
export function canHideSidebarRowItem(id: SidebarRowItemId): boolean {
  return id !== 'title'
}

export interface SidebarRowToken {
  readonly id: SidebarRowItemId
  readonly form: SidebarRowItemForm | null
  /** Unique in a layout, so two spacers can be told apart. */
  readonly key: string
}

export interface SidebarRowLayout {
  /** The lines of the row from the top: 1 to `MAX_SIDEBAR_ROW_LINES`. */
  readonly lines: readonly (readonly SidebarRowToken[])[]
  readonly hidden: readonly SidebarRowToken[]
  /** Keep every line that has items, so every row has the same height. Off,
   *  a line with nothing to show for a session folds away. */
  readonly sameHeight: boolean
  /** Less space above, below, and between the lines of a row. */
  readonly compact: boolean
  /** Stored tokens this client does not know, kept on their line so a save
   *  here never erases a newer client's choice. */
  readonly foreign: SidebarRowForeignTokens
}

export interface SidebarRowForeignTokens {
  /** One list for each line of the layout. */
  readonly lines: readonly (readonly string[])[]
  readonly hidden: readonly string[]
}

/** A layout while a change builds it. */
interface SidebarRowDraft {
  lines: SidebarRowToken[][]
  hidden: SidebarRowToken[]
  sameHeight: boolean
  compact: boolean
  foreign: SidebarRowForeignTokens
}

interface SidebarRowStoredLines {
  lines: string[][]
  hidden: string[]
}

// The row as it was before its layout could change. Stored as `id` or `id:form`.
const DEFAULT_LINES = {
  lines: [
    ['projectIcon', 'projectName', 'owner', 'host:wide', 'spacer', 'status'],
    ['title:truncate', 'pullRequest', 'startedSessions'],
  ],
  hidden: ['branch:wide', 'provider'],
} satisfies { lines: readonly (readonly string[])[]; hidden: readonly string[] }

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

/** Every lane of a layout, top line first and the hidden lane last. */
export function sidebarRowLanes(layout: SidebarRowLayout): SidebarRowLane[] {
  return [...layout.lines.map((_, index) => index), 'hidden']
}

/** The tokens of one lane; empty for a line the layout does not have. */
export function sidebarRowLaneTokens(layout: SidebarRowLayout, lane: SidebarRowLane): readonly SidebarRowToken[] {
  return lane === 'hidden' ? layout.hidden : (layout.lines[lane] ?? [])
}

function hasLane(layout: SidebarRowLayout, lane: SidebarRowLane): boolean {
  return lane === 'hidden' || (Number.isInteger(lane) && lane >= 0 && lane < layout.lines.length)
}

export function resolveSidebarRowLayout(stored: StoredSidebarRowLayout): SidebarRowLayout {
  const source = (stored.lines?.length ?? 0) > 0 ? stored : DEFAULT_LINES
  const storedLines = (source.lines ?? []).slice(0, MAX_SIDEBAR_ROW_LINES)
  const lines: SidebarRowToken[][] = storedLines.map(() => [])
  const hidden: SidebarRowToken[] = []
  const foreign: SidebarRowStoredLines = { lines: storedLines.map(() => []), hidden: [] }
  const last = lines.length - 1
  const placed = new Set<SidebarRowItemId>()
  let spacers = 0
  const place = (lane: SidebarRowLane, token: Omit<SidebarRowToken, 'key'>) => {
    if (token.id === 'spacer') {
      if (lane !== 'hidden') lines[lane].push({ ...token, key: `spacer-${spacers++}` })
      return
    }
    if (placed.has(token.id)) return
    placed.add(token.id)
    // The title stays on a line: the second, or the only one.
    const shownLane = lane === 'hidden' && !canHideSidebarRowItem(token.id) ? Math.min(1, last) : lane
    if (shownLane === 'hidden') hidden.push({ ...token, key: token.id })
    else lines[shownLane].push({ ...token, key: token.id })
  }
  const placeStored = (lane: SidebarRowLane, values: readonly string[], unknown: string[]) => {
    for (const value of values) {
      const token = parseToken(value)
      if (token) place(lane, token)
      else unknown.push(value)
    }
  }
  storedLines.forEach((values, index) => placeStored(index, values, foreign.lines[index]))
  placeStored('hidden', source.hidden ?? [], foreign.hidden)
  // An item the stored layout never names, such as one added later, takes its
  // default line, or the last line when the layout has fewer.
  const placeDefault = (lane: SidebarRowLane, values: readonly string[]) => {
    for (const value of values) {
      const token = parseToken(value)
      if (token && token.id !== 'spacer') place(lane, token)
    }
  }
  DEFAULT_LINES.lines.forEach((values, index) => placeDefault(Math.min(index, last), values))
  placeDefault('hidden', DEFAULT_LINES.hidden)
  return { lines, hidden, sameHeight: stored.sameHeight === true, compact: stored.compact === true, foreign }
}

export const DEFAULT_SIDEBAR_ROW_LAYOUT = resolveSidebarRowLayout({})

const tokenText = (token: SidebarRowToken) => (token.form ? `${token.id}:${token.form}` : token.id)

function linesOf(layout: SidebarRowLayout): SidebarRowStoredLines {
  return {
    lines: layout.lines.map((tokens, index) => [...tokens.map(tokenText), ...(layout.foreign.lines[index] ?? [])]),
    hidden: [...layout.hidden.map(tokenText), ...layout.foreign.hidden],
  }
}

export function isDefaultSidebarRowLayout(layout: SidebarRowLayout): boolean {
  if (layout.sameHeight || layout.compact) return false
  return JSON.stringify(linesOf(layout)) === JSON.stringify(linesOf(DEFAULT_SIDEBAR_ROW_LAYOUT))
}

/** What to save. The default layout saves as `{}`. */
export function storedSidebarRowLayout(layout: SidebarRowLayout): StoredSidebarRowLayout {
  if (isDefaultSidebarRowLayout(layout)) return {}
  const stored: StoredSidebarRowLayout = linesOf(layout)
  if (layout.sameHeight) stored.sameHeight = true
  if (layout.compact) stored.compact = true
  return stored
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

export function findSidebarRowToken(layout: SidebarRowLayout, key: string): { lane: SidebarRowLane; index: number; token: SidebarRowToken } | null {
  for (const lane of sidebarRowLanes(layout)) {
    const tokens = sidebarRowLaneTokens(layout, lane)
    const index = tokens.findIndex((token) => token.key === key)
    if (index !== -1) return { lane, index, token: tokens[index] }
  }
  return null
}

function withLanes(layout: SidebarRowLayout, map: (tokens: readonly SidebarRowToken[]) => SidebarRowToken[]): SidebarRowDraft {
  return { ...layout, lines: layout.lines.map(map), hidden: map(layout.hidden) }
}

function draftLane(draft: SidebarRowDraft, lane: SidebarRowLane): SidebarRowToken[] {
  return lane === 'hidden' ? draft.hidden : draft.lines[lane]
}

/**
 * The layout after the token `key` moves to `index` of `lane`. An index past
 * the end appends. A spacer moved to hidden is removed. The title does not
 * move to hidden.
 */
export function moveSidebarRowToken(layout: SidebarRowLayout, key: string, lane: SidebarRowLane, index: number): SidebarRowLayout {
  const found = findSidebarRowToken(layout, key)
  if (!found || !hasLane(layout, lane)) return layout
  if (lane === 'hidden' && !canHideSidebarRowItem(found.token.id)) return layout
  const next = withLanes(layout, (tokens) => tokens.filter((token) => token.key !== key))
  if (found.token.id === 'spacer' && lane === 'hidden') return next
  const tokens = draftLane(next, lane)
  tokens.splice(Math.max(0, Math.min(index, tokens.length)), 0, found.token)
  return next
}

export type SidebarRowMoveDirection = 'left' | 'right' | 'up' | 'down'

/**
 * A keyboard move: left and right go one place along the lane, up and down go
 * to the lane above or below at the same place. Null when the token cannot
 * move that way.
 */
export function stepSidebarRowToken(layout: SidebarRowLayout, key: string, direction: SidebarRowMoveDirection): SidebarRowLayout | null {
  const found = findSidebarRowToken(layout, key)
  if (!found) return null
  if (direction === 'left' || direction === 'right') {
    const index = found.index + (direction === 'left' ? -1 : 1)
    if (index < 0 || index >= sidebarRowLaneTokens(layout, found.lane).length) return null
    return moveSidebarRowToken(layout, key, found.lane, index)
  }
  const lanes = sidebarRowLanes(layout)
  const lane = lanes[lanes.indexOf(found.lane) + (direction === 'up' ? -1 : 1)]
  if (lane === undefined || (lane === 'hidden' && !canHideSidebarRowItem(found.token.id))) return null
  return moveSidebarRowToken(layout, key, lane, found.index)
}

/**
 * The layout with `count` lines. New lines start empty. The items of a line
 * that goes away move to the end of the new last line, so nothing is lost.
 */
export function setSidebarRowLineCount(layout: SidebarRowLayout, count: number): SidebarRowLayout {
  const target = Math.max(1, Math.min(MAX_SIDEBAR_ROW_LINES, Math.trunc(count)))
  if (target === layout.lines.length) return layout
  const resize = <T>(lines: readonly (readonly T[])[]): T[][] => {
    const kept = Array.from({ length: target }, (_, index) => [...(lines[index] ?? [])])
    kept[target - 1].push(...lines.slice(target).flat())
    return kept
  }
  return {
    ...layout,
    lines: resize(layout.lines),
    foreign: { ...layout.foreign, lines: resize(layout.foreign.lines) },
  }
}

export function setSidebarRowTokenForm(layout: SidebarRowLayout, key: string, form: SidebarRowItemForm): SidebarRowLayout {
  return withLanes(layout, (tokens) =>
    tokens.map((token) => (token.key === key && sidebarRowItemForms(token.id).includes(form) ? { ...token, form } : token)),
  )
}

export function setSidebarRowSameHeight(layout: SidebarRowLayout, sameHeight: boolean): SidebarRowLayout {
  return { ...layout, sameHeight }
}

export function setSidebarRowCompact(layout: SidebarRowLayout, compact: boolean): SidebarRowLayout {
  return { ...layout, compact }
}

export interface SidebarRowSpacerInsert {
  readonly layout: SidebarRowLayout
  /** The new spacer's key, to focus its chip. */
  readonly key: string
}

/** A new spacer at the end of line `line`, by its index from the top. */
export function insertSidebarRowSpacer(layout: SidebarRowLayout, line: number): SidebarRowSpacerInsert {
  const used = new Set(sidebarRowLanes(layout).flatMap((lane) => sidebarRowLaneTokens(layout, lane).map((token) => token.key)))
  let n = 0
  while (used.has(`spacer-${n}`)) n++
  const key = `spacer-${n}`
  const next = withLanes(layout, (tokens) => [...tokens])
  next.lines[Math.max(0, Math.min(line, next.lines.length - 1))].push({ id: 'spacer', form: null, key })
  return { layout: next, key }
}

export function sidebarRowTokenOf(layout: SidebarRowLayout, id: SidebarRowItemId): SidebarRowToken | null {
  for (const lane of sidebarRowLanes(layout)) {
    const token = sidebarRowLaneTokens(layout, lane).find((candidate) => candidate.id === id)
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
  /** The status mark of a layout that hides the status: it ends the top line. */
  readonly endsLine: boolean
}

const HIDDEN_STATUS_TOKEN: SidebarRowToken = { id: 'status', form: null, key: 'status' }

/** The lines that show, each with its index in the layout and its cells. */
export type SidebarRowLines = ReadonlyArray<{ readonly line: number; readonly cells: readonly SidebarRowCell[] }>

const CONTEXT_TEXT = new Set<SidebarRowItemId>(['projectName', 'owner', 'host', 'branch'])

/**
 * The lines one row draws. An item with nothing to state for the row, such as
 * a pull request on a row without one, is left out. A line then folds away
 * when it has nothing left but spacers, unless it holds the title or the
 * status (the row's mark and its actions), or the layout keeps every line
 * that has items. A hidden status still draws its mark, without its time, at
 * the end of the top line that shows: the mark and the hover actions are how
 * a row states its work and is closed.
 */
export function resolveSidebarRowLines(layout: SidebarRowLayout, hasContent: (id: SidebarRowItemId) => boolean): SidebarRowLines {
  const lines: Array<{ line: number; cells: SidebarRowCell[] }> = []
  layout.lines.forEach((tokens, line) => {
    if (tokens.length === 0) return
    const cells: SidebarRowCell[] = []
    let previous: SidebarRowItemId | null = null
    let holdsContent = false
    for (const token of tokens) {
      if (token.id === 'spacer') {
        cells.push({ token, separated: false, endsLine: false })
        continue
      }
      if (!hasContent(token.id)) continue
      holdsContent = true
      const separated = CONTEXT_TEXT.has(token.id) && token.id !== 'projectName' && previous !== null && CONTEXT_TEXT.has(previous)
      cells.push({ token, separated, endsLine: false })
      previous = token.id
    }
    if (holdsContent || layout.sameHeight) lines.push({ line, cells })
  })
  if (!isSidebarRowItemShown(layout, 'status')) lines[0]?.cells.push({ token: HIDDEN_STATUS_TOKEN, separated: false, endsLine: true })
  return lines
}

/** px. The height of one line of a row. */
const LINE_HEIGHT = 19

/**
 * How tight a row of `lineCount` drawn lines sits: 0 has 8px above, below,
 * and between its lines; 1 has 6px; 2 has 4px above and below and 5px
 * between. A row of one or two lines is 0, and a row of three or more is 1,
 * because each line adds its gap and a tall row reads as loose. Compact
 * (`layout.compact`) is one step tighter. 5px between lines is the floor: the
 * hover actions hang 2.5px below their line and a pull request chip's hit
 * target reaches 2.5px above its own.
 */
export function sidebarRowTightness(layout: SidebarRowLayout, lineCount: number): 0 | 1 | 2 {
  const isTall = lineCount >= 3
  if (isTall && layout.compact) return 2
  return isTall || layout.compact ? 1 : 0
}

const PADDING = [8, 6, 4] as const
const LINE_GAP = [8, 6, 5] as const

/** Items every row has something to show for. */
const ALWAYS_SHOWN = new Set<SidebarRowItemId>(['title', 'status', 'projectIcon', 'projectName'])

/**
 * The height of a full row on this layout, for the list's size hint of a row
 * it has not painted. Exact for most rows; a row that folds a line, or a title
 * that wraps when every row does not reserve the second line, differs.
 */
export function sidebarRowHeightHint(layout: SidebarRowLayout): number {
  const lines = layout.lines.filter((tokens) =>
    tokens.some((token) => ALWAYS_SHOWN.has(token.id)) || (layout.sameHeight && tokens.length > 0),
  ).length
  const title = sidebarRowTokenOf(layout, 'title')
  const wrapLine = layout.sameHeight && title?.form === 'wrap' ? LINE_HEIGHT : 0
  const tightness = sidebarRowTightness(layout, lines)
  return 2 * PADDING[tightness] + lines * LINE_HEIGHT + Math.max(0, lines - 1) * LINE_GAP[tightness] + wrapLine
}

// ─── The editor ───

export interface ChipBox {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/**
 * The gap of a lane's chips that a pointer at (x, y) points into: the count of
 * chips that come before it in reading order. Chips wrap onto several rows.
 */
export function chipInsertionIndex(chips: readonly ChipBox[], x: number, y: number): number {
  return chips.filter((chip) => chip.bottom <= y || (chip.top <= y && (chip.left + chip.right) / 2 < x)).length
}

/**
 * The layout after a drop of `key` into gap `insertion` of `lane`, where the
 * gaps count the lane's chips with the dragged one still in it. The same
 * layout object when the drop leaves the chip where it is.
 */
export function dropSidebarRowToken(layout: SidebarRowLayout, key: string, lane: SidebarRowLane, insertion: number): SidebarRowLayout {
  const found = findSidebarRowToken(layout, key)
  if (!found) return layout
  const index = found.lane === lane && found.index < insertion ? insertion - 1 : insertion
  if (found.lane === lane && found.index === index) return layout
  return moveSidebarRowToken(layout, key, lane, index)
}
