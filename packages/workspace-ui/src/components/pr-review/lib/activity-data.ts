

import type {
  PrCommit,
  PrCommentActivityItem,
  PrConversationItem,
  PrLabelActivityItem,
  ReviewThread,
} from '@solus/contracts/providers'
import type { FileDiffMetadata, Hunk } from '@pierre/diffs'
import { quoteGitPath } from '@solus/client-core/git-path-name'
import { groupThreadsByReview, reviewIsEvent } from '@solus/client-core/review-groups'
import { labelChangeText } from '../../../lib/label-activity'
import { parsePatchMetadata, patchFileChunks } from '../../../lib/pierre-diff'
import type { PrArtifact } from './pr-artifacts'

export function threadStartsFolded(thread: Pick<ReviewThread, 'isResolved' | 'isOutdated'>): boolean {
  return thread.isResolved || thread.isOutdated
}

export type ActivityEvent =
  | { kind: 'commits'; ts: number; commits: PrCommit[] }
  | { kind: 'thread'; ts: number; thread: ReviewThread }
  | { kind: 'comment'; ts: number; comment: PrCommentActivityItem; threads: ReviewThread[] }
  | { kind: 'label'; ts: number; item: PrLabelActivityItem }
  | { kind: 'artifact'; ts: number; artifact: PrArtifact }

export type PrActivityDataSource =
  | 'details'
  | 'commits'
  | 'comments'
  | 'reviewers'
  | 'reviewer-candidates'
  | 'label-candidates'
  | 'changed-files'

export function activityEventKey(event: ActivityEvent): string {
  if (event.kind === 'commits') return `commits:${event.commits[0].sha}`
  if (event.kind === 'thread') return event.thread.id
  if (event.kind === 'label') return event.item.id
  if (event.kind === 'artifact') return `artifact:${event.artifact.workId}`
  return event.comment.id
}

export type ActivityFilter = 'all' | 'conversation' | 'commits'

export function filterActivityTimeline(
  events: ActivityEvent[],
  filter: ActivityFilter,
  unresolvedOnly: boolean,
): ActivityEvent[] {
  if (unresolvedOnly) {
    return events.flatMap((e): ActivityEvent[] => {
      if (e.kind === 'thread') return e.thread.isResolved ? [] : [e]
      if (e.kind !== 'comment') return []
      return e.threads
        .filter((thread) => !thread.isResolved)
        .map((thread) => ({ kind: 'thread', ts: threadTime(thread), thread }))
    })
  }
  if (filter === 'conversation') {
    return events.filter((event) => event.kind === 'thread' || event.kind === 'comment')
  }
  if (filter === 'commits') return events.filter((e) => e.kind === 'commits')
  return events
}

export function hasVisibleBody(body: string): boolean {
  return body.replace(/<!--[\s\S]*?-->/g, '').trim().length > 0
}

export function visibleConversationCount(items: PrConversationItem[]): number {
  return items.reduce(
    (count, item) => count + (item.kind !== 'label' && hasVisibleBody(item.body) ? 1 : 0),
    0,
  )
}

export const COMMIT_PREVIEW_COUNT = 3

export interface CommitRunPreview { visible: PrCommit[]; hidden: number }

export function commitRunPreview(
  commits: PrCommit[],
  expanded: boolean,
): CommitRunPreview {
  if (expanded || commits.length <= COMMIT_PREVIEW_COUNT + 1) return { visible: commits, hidden: 0 }
  return {
    visible: commits.slice(0, COMMIT_PREVIEW_COUNT),
    hidden: commits.length - COMMIT_PREVIEW_COUNT,
  }
}

export function commitRunAuthorLabel(commits: PrCommit[], fallback: string): string {
  const authors = [...new Set(commits.map((c) => c.author))].filter(Boolean)
  if (authors.length === 0) return fallback
  if (authors.length === 1) return authors[0]
  return `${authors[0]} and ${authors.length - 1} other${authors.length > 2 ? 's' : ''}`
}

function threadTime(thread: ReviewThread): number {
  return new Date(thread.comments[0]?.createdAt ?? 0).getTime()
}

export function buildActivityTimeline(
  commits: PrCommit[],
  threads: ReviewThread[],
  comments: PrConversationItem[],
  artifacts: PrArtifact[] = [],
): ActivityEvent[] {
  type Raw =
    | { kind: 'commit'; ts: number; commit: PrCommit }
    | { kind: 'thread'; ts: number; thread: ReviewThread }
    | { kind: 'comment'; ts: number; comment: PrCommentActivityItem; threads: ReviewThread[] }
    | { kind: 'label'; ts: number; item: PrLabelActivityItem }
    | { kind: 'artifact'; ts: number; artifact: PrArtifact }
  const raw: Raw[] = []
  const groups = groupThreadsByReview(comments, threads)
  for (const artifact of artifacts) {
    raw.push({ kind: 'artifact', ts: artifact.linkedAt, artifact })
  }
  for (const commit of commits) {
    raw.push({ kind: 'commit', ts: new Date(commit.committedAt).getTime(), commit })
  }
  for (const thread of groups.standalone) {
    raw.push({ kind: 'thread', ts: threadTime(thread), thread })
  }
  for (const comment of comments) {
    const ts = new Date(comment.createdAt).getTime()
    if (comment.kind === 'label') {
      raw.push({ kind: 'label', ts, item: comment })
      continue
    }
    const nested = (groups.byReview.get(comment.id) ?? []).sort((a, b) => threadTime(a) - threadTime(b))
    if (!reviewIsEvent(comment, nested)) continue
    raw.push({ kind: 'comment', ts, comment, threads: nested })
  }
  raw.sort((a, b) => a.ts - b.ts)

  const events: ActivityEvent[] = []
  for (const item of raw) {
    if (item.kind === 'commit') {
      const last = events[events.length - 1]
      if (last?.kind === 'commits') {
        last.commits.push(item.commit)
        last.ts = item.ts
      } else {
        events.push({ kind: 'commits', ts: item.ts, commits: [item.commit] })
      }
    } else if (item.kind === 'thread') {
      events.push({ kind: 'thread', ts: item.ts, thread: item.thread })
    } else if (item.kind === 'label') {
      events.push({ kind: 'label', ts: item.ts, item: item.item })
    } else if (item.kind === 'artifact') {
      events.push({ kind: 'artifact', ts: item.ts, artifact: item.artifact })
    } else {
      events.push({ kind: 'comment', ts: item.ts, comment: item.comment, threads: item.threads })
    }
  }
  return events
}

export function reviewActivityText(comment: PrCommentActivityItem): string {
  if (comment.reviewState !== 'DISMISSED') return 'reviewed'
  switch (comment.previousReviewState) {
    case 'APPROVED': return 'previously approved'
    case 'CHANGES_REQUESTED': return 'previously requested changes'
    case 'COMMENTED': return 'previously commented'
    default: return 'reviewed'
  }
}

export function prLabelActivityText(item: PrLabelActivityItem, viewerLogin: string): string {
  const who = item.author === viewerLogin ? 'You' : item.author || 'Someone'
  return labelChangeText(
    who,
    item.action === 'added' ? [item.label.name] : [],
    item.action === 'removed' ? [item.label.name] : [],
  )
}

export interface PrActivityTarget {
  number: number
  title: string
  host?: string
  remoteOwner?: string
  owner?: string
  repo?: string
  baseRef?: string
  headRef?: string
  baseSha?: string
  headSha?: string
  authorAvatarUrl?: string
}

export function hunkToPatch(filePath: string, hunk: string): string {
  const oldPath = quoteGitPath(`a/${filePath}`)
  const newPath = quoteGitPath(`b/${filePath}`)
  return `diff --git ${oldPath} ${newPath}\n--- ${oldPath}\n+++ ${newPath}\n${hunk}\n`
}

export function diffLineCount(hunk: string): number {
  const lines = hunk.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return Math.max(0, lines.length - 1)
}

export const ACTIVITY_DIFF_CONTEXT_LINES = 3

export interface ActivityDiffPreview {
  hunk: string
  hiddenBeforeLineCount: number
  hiddenAfterLineCount: number
}

interface HunkRow {
  prefix: ' ' | '-' | '+'
  text: string
  oldLine: number | null
  newLine: number | null
}

function hunkRows(file: FileDiffMetadata, hunk: Hunk): HunkRow[] {
  const rows: HunkRow[] = []
  const oldLine = (index: number) => hunk.deletionStart + index - hunk.deletionLineIndex
  const newLine = (index: number) => hunk.additionStart + index - hunk.additionLineIndex
  for (const content of hunk.hunkContent) {
    if (content.type === 'context') {
      for (let offset = 0; offset < content.lines; offset++) {
        const deletionIndex = content.deletionLineIndex + offset
        const additionIndex = content.additionLineIndex + offset
        rows.push({ prefix: ' ', text: file.additionLines[additionIndex] ?? '', oldLine: oldLine(deletionIndex), newLine: newLine(additionIndex) })
      }
      continue
    }
    for (let offset = 0; offset < content.deletions; offset++) {
      const index = content.deletionLineIndex + offset
      rows.push({ prefix: '-', text: file.deletionLines[index] ?? '', oldLine: oldLine(index), newLine: null })
    }
    for (let offset = 0; offset < content.additions; offset++) {
      const index = content.additionLineIndex + offset
      rows.push({ prefix: '+', text: file.additionLines[index] ?? '', oldLine: null, newLine: newLine(index) })
    }
  }
  return rows
}

function rowLines(row: HunkRow): string[] {
  if (row.text.endsWith('\n')) return [row.prefix + row.text.slice(0, -1)]
  return [row.prefix + row.text, '\\ No newline at end of file']
}

export function activityDiffPreview(
  hunk: string,
  anchorLine: number | null,
  side: 'LEFT' | 'RIGHT',
  showBefore = false,
  showAfter = false,
): ActivityDiffPreview {
  const file = parsePatchMetadata(hunkToPatch('preview', hunk))
  const parsedHunk = file?.hunks[0]
  const rows = file && parsedHunk ? hunkRows(file, parsedHunk) : []
  if (!parsedHunk || rows.length === 0) {
    return { hunk, hiddenBeforeLineCount: 0, hiddenAfterLineCount: 0 }
  }

  const anchorRow = anchorLine === null
    ? -1
    : rows.findIndex((row) => (side === 'LEFT' ? row.oldLine : row.newLine) === anchorLine)
  const anchorIndex = anchorRow === -1 ? rows.length - 1 : anchorRow
  const previewStart = Math.max(0, anchorIndex - ACTIVITY_DIFF_CONTEXT_LINES)
  const previewEnd = Math.min(rows.length, anchorIndex + ACTIVITY_DIFF_CONTEXT_LINES + 1)
  const start = showBefore ? 0 : previewStart
  const end = showAfter ? rows.length : previewEnd
  const hiddenBeforeLineCount = previewStart
  const hiddenAfterLineCount = rows.length - previewEnd
  if (start === 0 && end === rows.length) {
    return { hunk, hiddenBeforeLineCount, hiddenAfterLineCount }
  }

  const omittedRows = rows.slice(0, start)
  const visibleRows = rows.slice(start, end)
  const oldStart = parsedHunk.deletionStart + omittedRows.filter((row) => row.oldLine !== null).length
  const newStart = parsedHunk.additionStart + omittedRows.filter((row) => row.newLine !== null).length
  const oldCount = visibleRows.filter((row) => row.oldLine !== null).length
  const newCount = visibleRows.filter((row) => row.newLine !== null).length
  const context = parsedHunk.hunkContext ? ` ${parsedHunk.hunkContext}` : ''
  const previewHeader = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${context}`

  return {
    hunk: [previewHeader, ...visibleRows.flatMap(rowLines)].join('\n'),
    hiddenBeforeLineCount,
    hiddenAfterLineCount,
  }
}

function hunkAtLine(file: FileDiffMetadata, line: number, side: 'LEFT' | 'RIGHT'): string | null {
  const hunk = file.hunks.find((candidate) => {
    const start = side === 'LEFT' ? candidate.deletionStart : candidate.additionStart
    const count = side === 'LEFT' ? candidate.deletionCount : candidate.additionCount
    return line >= start && line < start + count
  })
  if (!hunk) return null
  const header = hunk.hunkSpecs?.replace(/\r?\n$/, '')
    ?? `@@ -${hunk.deletionStart},${hunk.deletionCount} +${hunk.additionStart},${hunk.additionCount} @@`
  return [header, ...hunkRows(file, hunk).flatMap(rowLines)].join('\n')
}

export function reviewThreadDiffHunks(
  patch: string | null,
  events: readonly ActivityEvent[],
): Map<string, string> {
  const hunks = new Map<string, string>()
  if (!patch) return hunks
  const threadsByPath = new Map<string, ReviewThread[]>()
  const addThread = (thread: ReviewThread) => {
    if (thread.line === null) return
    const threads = threadsByPath.get(thread.filePath)
    if (threads) threads.push(thread)
    else threadsByPath.set(thread.filePath, [thread])
  }
  for (const event of events) {
    if (event.kind === 'thread') addThread(event.thread)
    else if (event.kind === 'comment') event.threads.forEach(addThread)
  }
  if (threadsByPath.size === 0) return hunks

  for (const chunk of patchFileChunks(patch)) {
    const threads = [
      ...(threadsByPath.get(chunk.path) ?? []),
      ...(chunk.previousPath ? threadsByPath.get(chunk.previousPath) ?? [] : []),
    ]
    if (threads.length === 0) continue
    const file = parsePatchMetadata(chunk.text)
    if (!file) continue
    for (const thread of threads) {
      if (thread.line === null) continue
      const hunk = hunkAtLine(file, thread.line, thread.side)
      if (hunk) hunks.set(thread.id, hunk)
    }
  }
  return hunks
}

export function fileName(path: string): string {
  return path.split('/').pop() ?? path
}

export function dirName(path: string): string {
  const i = path.lastIndexOf('/')
  return i > 0 ? path.slice(0, i + 1) : ''
}
