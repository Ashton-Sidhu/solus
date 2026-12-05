import { MAX_SIDEBAR_ROW_LINES, type PersonalSettings } from '@solus/contracts/settings'


export type StoredSidebarRowLayout = PersonalSettings['sidebarRowLayout']

export { MAX_SIDEBAR_ROW_LINES }

export type SidebarRowLane = number | 'hidden'

export const SIDEBAR_ROW_ITEMS = [
  { id: 'title', label: 'Session title' },
  { id: 'status', label: 'Status and time' },
  { id: 'projectIcon', label: 'Project icon' },
  { id: 'projectName', label: 'Project name' },
  { id: 'owner', label: 'Owner' },
  { id: 'host', label: 'Host' },
  { id: 'branch', label: 'Branch' },
  { id: 'pullRequest', label: 'Pull request' },
  { id: 'issues', label: 'Issues' },
  { id: 'startedSessions', label: 'Started sessions' },
  { id: 'provider', label: 'Provider' },
  { id: 'spacer', label: 'Spacer' },
] as const

export type SidebarRowItemId = (typeof SIDEBAR_ROW_ITEMS)[number]['id']
export type SidebarRowItemForm = 'wide' | 'full' | 'compact' | 'truncate' | 'wrap'

const TITLE_FORMS: readonly SidebarRowItemForm[] = ['truncate', 'wrap']
const HOST_FORMS: readonly SidebarRowItemForm[] = ['wide', 'full', 'compact']
const BRANCH_FORMS: readonly SidebarRowItemForm[] = ['wide', 'compact']

export function sidebarRowItemForms(id: SidebarRowItemId): readonly SidebarRowItemForm[] {
  if (id === 'title') return TITLE_FORMS
  if (id === 'host') return HOST_FORMS
  if (id === 'branch') return BRANCH_FORMS
  return []
}

export function canHideSidebarRowItem(id: SidebarRowItemId): boolean {
  return id !== 'title'
}

export interface SidebarRowToken {
  readonly id: SidebarRowItemId
  readonly form: SidebarRowItemForm | null
  readonly key: string
}

export interface SidebarRowLayout {
  readonly lines: readonly (readonly SidebarRowToken[])[]
  readonly hidden: readonly SidebarRowToken[]
  readonly sameHeight: boolean
  readonly compact: boolean
  readonly foreign: SidebarRowForeignTokens
}

export interface SidebarRowForeignTokens {
  readonly lines: readonly (readonly string[])[]
  readonly hidden: readonly string[]
}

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

const DEFAULT_LINES = {
  lines: [
    ['projectIcon', 'projectName', 'owner', 'host:wide', 'spacer', 'status'],
    ['title:truncate', 'issues', 'pullRequest', 'startedSessions'],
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

export function sidebarRowLanes(layout: SidebarRowLayout): SidebarRowLane[] {
  return [...layout.lines.map((_, index) => index), 'hidden']
}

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

export function storedSidebarRowLayout(layout: SidebarRowLayout): StoredSidebarRowLayout {
  if (isDefaultSidebarRowLayout(layout)) return {}
  const stored: StoredSidebarRowLayout = linesOf(layout)
  if (layout.sameHeight) stored.sameHeight = true
  if (layout.compact) stored.compact = true
  return stored
}

let cachedKey: string | null = null
let cachedLayout = DEFAULT_SIDEBAR_ROW_LAYOUT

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
  readonly key: string
}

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


export interface SidebarRowCell {
  readonly token: SidebarRowToken
  readonly separated: boolean
  readonly endsLine: boolean
}

const HIDDEN_STATUS_TOKEN: SidebarRowToken = { id: 'status', form: null, key: 'status' }

export type SidebarRowLines = ReadonlyArray<{ readonly line: number; readonly cells: readonly SidebarRowCell[] }>

const CONTEXT_TEXT = new Set<SidebarRowItemId>(['projectName', 'owner', 'host', 'branch'])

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

const LINE_HEIGHT = 19

export function sidebarRowTightness(layout: SidebarRowLayout, lineCount: number): 0 | 1 | 2 {
  const isTall = lineCount >= 3
  if (isTall && layout.compact) return 2
  return isTall || layout.compact ? 1 : 0
}

const PADDING = [8, 6, 4] as const
const LINE_GAP = [8, 6, 5] as const

const ALWAYS_SHOWN = new Set<SidebarRowItemId>(['title', 'status', 'projectIcon', 'projectName'])

export function sidebarRowHeightHint(layout: SidebarRowLayout): number {
  const lines = layout.lines.filter((tokens) =>
    tokens.some((token) => ALWAYS_SHOWN.has(token.id)) || (layout.sameHeight && tokens.length > 0),
  ).length
  const title = sidebarRowTokenOf(layout, 'title')
  const wrapLine = layout.sameHeight && title?.form === 'wrap' ? LINE_HEIGHT : 0
  const tightness = sidebarRowTightness(layout, lines)
  return 2 * PADDING[tightness] + lines * LINE_HEIGHT + Math.max(0, lines - 1) * LINE_GAP[tightness] + wrapLine
}


export interface ChipBox {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

export function chipInsertionIndex(chips: readonly ChipBox[], x: number, y: number): number {
  return chips.filter((chip) => chip.bottom <= y || (chip.top <= y && (chip.left + chip.right) / 2 < x)).length
}

export function dropSidebarRowToken(layout: SidebarRowLayout, key: string, lane: SidebarRowLane, insertion: number): SidebarRowLayout {
  const found = findSidebarRowToken(layout, key)
  if (!found) return layout
  const index = found.lane === lane && found.index < insertion ? insertion - 1 : insertion
  if (found.lane === lane && found.index === index) return layout
  return moveSidebarRowToken(layout, key, lane, index)
}
