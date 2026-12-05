import { labelForKind } from './span-palette'
import { barExtent, unionLength, type Interval, type WaterfallRow } from './waterfall'









export const GROUP_FROM = 2

export interface WaterfallGroup {
  id: string
  spanKind: string
  label: string
  color: string
  memberCount: number
  spanCount: number
  detail: string
  totalMs: number
  share: number
  startOffsetMs: number
  errorCount: number
}

export interface SpanNode {
  type: 'span'
  id: string
  row: WaterfallRow
  children: WaterfallNode[]
}

export interface GroupNode {
  type: 'group'
  id: string
  group: WaterfallGroup
  members: SpanNode[]
}

export type WaterfallNode = SpanNode | GroupNode

function treeFromRows(rows: WaterfallRow[]): RawNode[] {
  const roots: RawNode[] = []
  const stack: RawNode[] = []
  for (const row of rows) {
    const node: RawNode = { row, children: [] }
    while (stack.length > row.depth) stack.pop()
    const parent = stack[row.depth - 1]
    if (parent) parent.children.push(node)
    else roots.push(node)
    stack[row.depth] = node
  }
  return roots
}

interface RawNode {
  row: WaterfallRow
  children: RawNode[]
}

function countSpans(node: RawNode): number {
  return 1 + node.children.reduce((total, child) => total + countSpans(child), 0)
}

function countErrors(node: RawNode): number {
  return (
    (node.row.status === 'error' ? 1 : 0) +
    node.children.reduce((total, child) => total + countErrors(child), 0)
  )
}

function intervalOfRow(row: WaterfallRow): Interval {
  return { from: row.startOffsetMs, to: row.startOffsetMs + (row.durationMs ?? 0) }
}

function memberDetail(members: RawNode[]): string {
  const counts = new Map<string, number>()
  for (const member of members) {
    const name = member.row.span?.name ?? member.row.kind
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  if (counts.size < 2) return ''
  const ordered = [...counts.entries()].sort((a, b) => b[1] - a[1])
  const shown = ordered.slice(0, 2).map(([name, count]) => (count > 1 ? `${name} ×${count}` : name))
  const rest = ordered.length - shown.length
  return rest > 0 ? `${shown.join(', ')}, +${rest}` : shown.join(', ')
}

function laneLabel(kind: string, members: RawNode[]): string {
  if (kind !== 'internal.dispatch_step') return labelForKind(kind)
  const names = members.map((member) => member.row.span?.name ?? member.row.kind)
  const shown = names.slice(0, 3).join(', ')
  return names.length > 3 ? `${shown}, +${names.length - 3}` : shown
}

function runsOfKind(children: RawNode[]): RawNode[][] {
  const runs: RawNode[][] = []
  for (const child of children) {
    const current = runs[runs.length - 1]
    if (current && current[0].row.kind === child.row.kind) current.push(child)
    else runs.push([child])
  }
  return runs
}

function groupChildren(parentSpanId: string, children: RawNode[], totalMs: number): WaterfallNode[] {
  const nodes: WaterfallNode[] = []
  let position = 0
  for (const members of runsOfKind(children)) {
    const spanNodes = members.map((member) => toSpanNode(member, totalMs))
    position += 1
    if (members.length < GROUP_FROM) {
      nodes.push(...spanNodes)
      continue
    }
    const kind = members[0].row.kind
    const id = `${parentSpanId}::${kind}::${position}`
    const groupMs = unionLength(members.map((member) => intervalOfRow(member.row)))
    nodes.push({
      type: 'group',
      id,
      group: {
        id,
        spanKind: kind,
        label: laneLabel(kind, members),
        color: members[0].row.color,
        memberCount: members.length,
        spanCount: members.reduce((total, member) => total + countSpans(member), 0),
        detail: memberDetail(members),
        totalMs: groupMs,
        share: groupMs / totalMs,
        startOffsetMs: members[0].row.startOffsetMs,
        errorCount: members.reduce((total, member) => total + countErrors(member), 0),
      },
      members: spanNodes,
    })
  }
  return nodes
}

function toSpanNode(node: RawNode, totalMs: number): SpanNode {
  return {
    type: 'span',
    id: node.row.spanId,
    row: node.row,
    children: groupChildren(node.row.spanId, node.children, totalMs),
  }
}

export function buildWaterfallTree(rows: WaterfallRow[], totalMs: number): WaterfallNode[] {
  return treeFromRows(rows).map((node) => toSpanNode(node, Math.max(1, totalMs)))
}

export interface SpanLine {
  type: 'span'
  id: string
  depth: number
  row: WaterfallRow
  expandable: boolean
  expanded: boolean
  hiddenCount: number
}

export interface GroupLine {
  type: 'group'
  id: string
  depth: number
  group: WaterfallGroup
  expanded: boolean
}

export type WaterfallLine = SpanLine | GroupLine

function hiddenUnder(nodes: WaterfallNode[]): number {
  return nodes.reduce(
    (total, node) => total + (node.type === 'group' ? node.group.spanCount : 1 + hiddenUnder(node.children)),
    0,
  )
}

export function flattenTree(
  nodes: WaterfallNode[],
  expanded: ReadonlySet<string>,
  depth = 0,
): WaterfallLine[] {
  const lines: WaterfallLine[] = []
  for (const node of nodes) {
    const isRoot = depth === 0 && node.type === 'span'
    const isOpen = isRoot || expanded.has(node.id)
    if (node.type === 'group') {
      lines.push({ type: 'group', id: node.id, depth, group: node.group, expanded: isOpen })
      if (isOpen) lines.push(...flattenTree(node.members, expanded, depth + 1))
      continue
    }
    lines.push({
      type: 'span',
      id: node.id,
      depth,
      row: node.row,
      expandable: !isRoot && node.children.length > 0,
      expanded: isOpen,
      hiddenCount: hiddenUnder(node.children),
    })
    if (isOpen) lines.push(...flattenTree(node.children, expanded, depth + 1))
  }
  return lines
}

export function previewLineCount(lines: WaterfallLine[], limit: number): number {
  let topLevelCount = 0
  for (const [index, line] of lines.entries()) {
    if (line.depth > 1) continue
    if (topLevelCount === limit) return index
    topLevelCount += 1
  }
  return lines.length
}

export interface LineActivation {
  toggleId: string | null
  selectSpanId: string | null
}

export function activation(line: WaterfallLine): LineActivation {
  if (line.type === 'group') return { toggleId: line.id, selectSpanId: null }
  if (line.expandable) return { toggleId: line.id, selectSpanId: null }
  return { toggleId: null, selectSpanId: line.row.spanId }
}

export function expandableIds(nodes: WaterfallNode[]): string[] {
  const ids: string[] = []
  const walk = (level: WaterfallNode[], depth: number): void => {
    for (const node of level) {
      if (node.type === 'group') {
        ids.push(node.id)
        walk(node.members, depth + 1)
      } else if (node.children.length > 0) {
        if (depth > 0) ids.push(node.id)
        walk(node.children, depth + 1)
      }
    }
  }
  walk(nodes, 0)
  return ids
}

export function pathToSpan(nodes: WaterfallNode[], spanId: string): string[] {
  const walk = (level: WaterfallNode[], ancestors: string[], depth: number): string[] | null => {
    for (const node of level) {
      if (node.type === 'group') {
        const found = walk(node.members, [...ancestors, node.id], depth + 1)
        if (found) return found
        continue
      }
      if (node.row.spanId === spanId) return ancestors
      const found = walk(node.children, depth > 0 ? [...ancestors, node.id] : ancestors, depth + 1)
      if (found) return found
    }
    return null
  }
  return walk(nodes, [], 0) ?? []
}

export interface WaterfallBar {
  id: string
  lineId: string
  spanId: string
  label: string
  title: string
  color: string
  durationMs: number | null
  from: number
  to: number
  faded: boolean
}

function barColor(row: WaterfallRow): string {
  return row.status === 'error' ? 'var(--failure)' : row.color
}

function barOf(row: WaterfallRow, lineId: string, totalMs: number, faded: boolean): WaterfallBar {
  const [from, to] = barExtent(row, totalMs)
  return {
    id: `${lineId}:${row.spanId}`,
    lineId,
    spanId: row.spanId,
    label: row.label,
    title: row.title,
    color: barColor(row),
    durationMs: row.durationMs,
    from,
    to,
    faded,
  }
}

export function barsForLines(
  lines: WaterfallLine[],
  nodes: WaterfallNode[],
  totalMs: number,
): WaterfallBar[] {
  const groupsById = new Map<string, GroupNode>()
  const collect = (level: WaterfallNode[]): void => {
    for (const node of level) {
      if (node.type === 'group') {
        groupsById.set(node.id, node)
        collect(node.members)
      } else collect(node.children)
    }
  }
  collect(nodes)

  const bars: WaterfallBar[] = []
  for (const line of lines) {
    if (line.type === 'span') {
      bars.push(barOf(line.row, line.id, totalMs, line.depth === 0))
      continue
    }
    const node = groupsById.get(line.id)
    if (!node) continue
    for (const member of node.members) {
      bars.push(barOf(member.row, line.id, totalMs, line.expanded))
    }
  }
  return bars
}
