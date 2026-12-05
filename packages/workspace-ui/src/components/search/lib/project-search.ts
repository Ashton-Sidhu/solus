import { hostPathBaseName } from '@solus/contracts/host-path'
import type { ProjectContentMatch, ProjectContentMatchRange } from '@solus/contracts/types'

export interface IndexedMatch extends ProjectContentMatch {
  index: number
}

export interface MatchGroup {
  key: string
  path: string
  name: string
  directory: string
  matches: IndexedMatch[]
}

export interface LineSegment {
  text: string
  isMatch: boolean
  color?: string
  fontStyle?: number
}

export interface VisibleLine {
  text: string
  ranges: ProjectContentMatchRange[]
}

export function splitPath(path: string): { name: string; directory: string } {
  const separator = path.lastIndexOf('/')
  return separator === -1
    ? { name: path, directory: '' }
    : { name: path.slice(separator + 1), directory: path.slice(0, separator) }
}

function fileKey(match: ProjectContentMatch): string {
  return `${match.root ?? ''}\0${match.path}`
}

export function groupMatches(matches: readonly ProjectContentMatch[], offset = 0): MatchGroup[] {
  const groups: MatchGroup[] = []
  matches.forEach((match, position) => {
    let group = groups.at(-1)
    const key = fileKey(match)
    if (!group || group.key !== key) {
      const shown = match.root ? `${hostPathBaseName(match.root)}/${match.path}` : match.path
      group = { key, path: match.path, ...splitPath(shown), matches: [] }
      groups.push(group)
    }
    group.matches.push({ ...match, index: offset + position })
  })
  return groups
}

function normalizeRanges(line: string, ranges: readonly ProjectContentMatchRange[]): ProjectContentMatchRange[] {
  const clamped = ranges
    .map((range) => ({
      start: Math.max(0, Math.min(line.length, range.start)),
      end: Math.max(0, Math.min(line.length, range.end)),
    }))
    .filter((range) => range.end > range.start)
    .sort((left, right) => left.start - right.start)

  const merged: ProjectContentMatchRange[] = []
  for (const range of clamped) {
    const previous = merged.at(-1)
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end)
    else merged.push({ ...range })
  }
  return merged
}

export function visibleLine(match: ProjectContentMatch, maxLength = 400): VisibleLine {
  const indent = match.lineContent.length - match.lineContent.trimStart().length
  const text = match.lineContent.slice(indent, indent + maxLength)
  return {
    text,
    ranges: normalizeRanges(
      text,
      match.matchRanges.map((range) => ({ start: range.start - indent, end: range.end - indent })),
    ),
  }
}

export function lineSegments(
  line: VisibleLine,
  tokens?: readonly LineSegmentToken[] | null,
): LineSegment[] {
  const source: readonly LineSegmentToken[] =
    tokens && tokens.length > 0 ? tokens : [{ content: line.text, offset: 0 }]

  const segments: LineSegment[] = []
  for (const token of source) {
    const tokenEnd = token.offset + token.content.length
    let cursor = token.offset
    for (const range of line.ranges) {
      if (range.end <= cursor) continue
      if (range.start >= tokenEnd) break
      const matchStart = Math.max(cursor, range.start)
      if (matchStart > cursor) segments.push(styled(line.text, cursor, matchStart, false, token))
      const matchEnd = Math.min(tokenEnd, range.end)
      segments.push(styled(line.text, matchStart, matchEnd, true, token))
      cursor = matchEnd
    }
    if (cursor < tokenEnd) segments.push(styled(line.text, cursor, tokenEnd, false, token))
  }
  return segments
}

export interface LineSegmentToken {
  content: string
  offset: number
  color?: string
  fontStyle?: number
}

function styled(
  line: string,
  start: number,
  end: number,
  isMatch: boolean,
  token: LineSegmentToken,
): LineSegment {
  const segment: LineSegment = { text: line.slice(start, end), isMatch }
  if (token.color) segment.color = token.color
  if (token.fontStyle) segment.fontStyle = token.fontStyle
  return segment
}

export function segmentStyle(segment: LineSegment): string | undefined {
  const style = segment.fontStyle ?? 0
  const parts = [
    segment.color ? `color:${segment.color}` : '',
    style & 1 ? 'font-style:italic' : '',
    style & 2 ? 'font-weight: 500' : '',
    style & 4 ? 'text-decoration:underline' : '',
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(';') : undefined
}

export function distinctFileCount(matches: readonly ProjectContentMatch[]): number {
  return new Set(matches.map(fileKey)).size
}
