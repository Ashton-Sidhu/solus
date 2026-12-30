import type { CheckConclusion, CheckItem, PrChecksSummary } from '@solus/contracts/checks-types'
import type { PullRequest } from '@solus/contracts/providers'
import { cutText } from '@solus/contracts/text-cut'
import type { PullRequestWatchState } from '../data/sessions/pull-request-watches'


export interface WatchRemark {
  id: string
  kind: 'comment' | 'review' | 'thread-comment'
  author: string
  body: string
  at: string
  url?: string
  path?: string
}

export interface WatchRead {
  pullRequest: Pick<PullRequest, 'number' | 'url' | 'title' | 'state' | 'headSha' | 'mergeable'>
  checks: PrChecksSummary
  remarks: WatchRemark[] | null
  viewer: string
  readAt: number
}

export type WatchNews =
  | { kind: 'checks-failed'; checks: CheckItem[] }
  | { kind: 'checks-awaiting-approval'; checks: CheckItem[] }
  | { kind: 'checks-passed'; checks: string[] }
  | { kind: 'all-checks-passed'; checks: string[] }
  | { kind: 'no-checks'; minutes: number }
  | { kind: 'remarks'; remarks: WatchRemark[] }
  | { kind: 'conflicting' }
  | { kind: 'closed' }

export type WatchEndReason =
  | 'merged'
  | 'closed'
  | 'remark-limit'
  | 'unreadable'
  | 'settled'
  | 'stopped'
  | 'unwatched'
  | 'unlinked'

export interface WatchEvaluation {
  next: PullRequestWatchState
  news: WatchNews[]
  end: 'merged' | 'closed' | 'remark-limit' | null
}

export const REMARK_ONLY_WAKE_LIMIT = 10

export const NO_CHECKS_GRACE_MS = 15 * 60_000

const FAILED_CONCLUSIONS = new Set<CheckConclusion>(['failure', 'cancelled', 'timed_out'])
const PASSING_CONCLUSIONS = new Set<CheckConclusion>(['success', 'neutral', 'skipped'])

export function initialWatchState(startedAt: number): PullRequestWatchState {
  return {
    headSha: null,
    failedChecks: [],
    passReported: false,
    passedChecks: [],
    remarksThrough: new Date(startedAt).toISOString(),
    remarkIdsAtWatermark: [],
    conflicting: false,
    remarkOnlyWakes: 0,
    owedChecks: [],
    checksAwaitedSince: null,
    approvalChecks: [],
  }
}

export function evaluateWatch(state: PullRequestWatchState, read: WatchRead): WatchEvaluation {
  const { pullRequest } = read
  if (pullRequest.state === 'merged') return { next: state, news: [], end: 'merged' }
  if (pullRequest.state === 'closed') return { next: state, news: [{ kind: 'closed' }], end: 'closed' }

  const headMoved = pullRequest.headSha !== state.headSha
  const next: PullRequestWatchState = headMoved
    ? { ...state, headSha: pullRequest.headSha, failedChecks: [], passReported: false, passedChecks: [], owedChecks: [], approvalChecks: [], conflicting: false }
    : { ...state }
  const news: WatchNews[] = []

  const checks = [...read.checks.required, ...read.checks.optional]
  if (headMoved) delete next.rerunChecks
  if (next.rerunChecks?.length) {
    const started = checks.filter(check => next.rerunChecks?.some(({ name, previous }) =>
      check.name === name && checkAttempt(check) !== previous))
    next.failedChecks = next.failedChecks.filter(id => !started.some(check => check.id === id))
    next.passedChecks = next.passedChecks.filter(name => !started.some(check => check.name === name))
    next.rerunChecks = next.rerunChecks.filter(({ name, previous }) =>
      !checks.some(check => check.name === name && checkAttempt(check) !== previous))
  }
  if (!next.rerunChecks?.length) news.push(...checkNews(next, read, checks, headMoved))

  if (pullRequest.mergeable !== null) {
    const conflicting = !pullRequest.mergeable
    if (conflicting && !next.conflicting) news.push({ kind: 'conflicting' })
    next.conflicting = conflicting
  }

  if (read.remarks) {
    const { fresh, watermark } = remarksAfter(state, read.remarks, read.viewer)
    if (fresh.length) {
      Object.assign(next, watermark)
      news.push({ kind: 'remarks', remarks: fresh })
    }
  }

  if (!news.length) return { next, news, end: null }
  next.remarkOnlyWakes = news.every((item) => item.kind === 'remarks') ? state.remarkOnlyWakes + 1 : 0
  return { next, news, end: next.remarkOnlyWakes >= REMARK_ONLY_WAKE_LIMIT ? 'remark-limit' : null }
}

export type RemarkWatermark = Pick<PullRequestWatchState, 'remarksThrough' | 'remarkIdsAtWatermark'>

interface FreshRemarks<Remark> {
  fresh: Remark[]
  watermark: RemarkWatermark
}

export function remarksAfter<Remark extends Pick<WatchRemark, 'id' | 'author' | 'at'>>(
  state: RemarkWatermark,
  remarks: readonly Remark[],
  viewer: string,
): FreshRemarks<Remark> {
  const { remarksThrough, remarkIdsAtWatermark } = state
  const fresh = remarks
    .filter((remark) => remark.author !== viewer && isAfterWatermark(remark, state))
    .sort((a, b) => a.at.localeCompare(b.at))
  const newest = fresh.at(-1)?.at
  if (newest === undefined) return { fresh, watermark: { remarksThrough, remarkIdsAtWatermark } }
  const tied = newest === remarksThrough ? remarkIdsAtWatermark : []
  return {
    fresh,
    watermark: { remarksThrough: newest, remarkIdsAtWatermark: [...tied, ...fresh.filter((remark) => remark.at === newest).map(({ id }) => id)] },
  }
}

function failedGateNews(next: PullRequestWatchState, checks: CheckItem[], failed: CheckItem[], newlyFailed: CheckItem[]): WatchNews[] {
  const running = checks.filter((check) => check.inFlight).map((check) => check.name)
  const owed = next.owedChecks.length > 0 && !newlyFailed.length
  next.owedChecks = owed || newlyFailed.length ? running : []
  return owed && !running.length ? [{ kind: 'checks-failed', checks: failed }] : []
}

export function checkAttempt(check: CheckItem): string {
  return JSON.stringify([check.id, check.inFlight, check.conclusion, check.startedAt, check.completedAt])
}

function checkNews(next: PullRequestWatchState, read: WatchRead, checks: CheckItem[], headMoved: boolean): WatchNews[] {
  const news: WatchNews[] = []
  const failed = checks.filter(isFailed)
  const newlyFailed = failed.filter((check) => !next.failedChecks.includes(check.id))
  next.failedChecks = failed.map((check) => check.id)
  if (newlyFailed.length) news.push({ kind: 'checks-failed', checks: newlyFailed })

  news.push(...approvalNews(next, checks))

  const gate = read.checks.required.length ? read.checks.required : checks
  if (gate.some(isFailed)) news.push(...failedGateNews(next, checks, failed, newlyFailed))
  else if (!next.approvalChecks.length) news.push(...passNews(next, read))
  news.push(...noChecksNews(next, read, headMoved))

  return news
}

function passNews(next: PullRequestWatchState, read: WatchRead): WatchNews[] {
  const { required, optional } = read.checks
  const checks = [...required, ...optional]
  const gate = required.length ? required : checks
  const optionalNames = new Set(optional.map((check) => check.name))
  const owed = next.owedChecks.filter((name) => optionalNames.has(name))
  next.owedChecks = owed
  if (!gate.length || !gate.every(isPassing)) return []
  const names = gate.map((check) => check.name)
  const grew = required.length > 0 && names.some((name) => !next.passedChecks.includes(name))
  const told = next.passReported
  next.passReported = true
  next.passedChecks = names
  if (!told || grew) {
    next.owedChecks = required.length
      ? optional.filter((check) => !isFailed(check) && !isPassing(check)).map((check) => check.name)
      : []
    return [{ kind: 'checks-passed', checks: names }]
  }
  if (!owed.length || !checks.every(isPassing)) return []
  next.owedChecks = []
  return [{ kind: 'all-checks-passed', checks: checks.map((check) => check.name) }]
}

function approvalNews(next: PullRequestWatchState, checks: CheckItem[]): WatchNews[] {
  const awaiting = checks.filter(isAwaitingApproval)
  const finished = new Set(checks.filter((check) => !isAwaitingApproval(check) && !check.inFlight && check.conclusion !== null).map((check) => check.name))
  const held = next.approvalChecks.filter((name) => !finished.has(name))
  const fresh = awaiting.filter((check) => !held.includes(check.name))
  next.approvalChecks = [...held, ...fresh.map((check) => check.name)]
  return fresh.length ? [{ kind: 'checks-awaiting-approval', checks: fresh }] : []
}

function noChecksNews(next: PullRequestWatchState, read: WatchRead, headMoved: boolean): WatchNews[] {
  if (read.checks.required.length || read.checks.optional.length) next.checksAwaitedSince = null
  else if (headMoved) next.checksAwaitedSince = new Date(read.readAt).toISOString()
  if (!next.checksAwaitedSince) return []
  const waited = read.readAt - Date.parse(next.checksAwaitedSince)
  if (waited < NO_CHECKS_GRACE_MS) return []
  next.checksAwaitedSince = null
  return [{ kind: 'no-checks', minutes: Math.round(waited / 60_000) }]
}

export function isFailed(check: CheckItem): boolean {
  return !check.inFlight && check.conclusion !== null && FAILED_CONCLUSIONS.has(check.conclusion)
}

function isAwaitingApproval(check: CheckItem): boolean {
  return !check.inFlight && check.conclusion === 'action_required'
}

export function isPassing(check: CheckItem): boolean {
  return !check.inFlight && check.conclusion !== null && PASSING_CONCLUSIONS.has(check.conclusion)
}

function isAfterWatermark(remark: Pick<WatchRemark, 'id' | 'at'>, state: RemarkWatermark): boolean {
  if (remark.at > state.remarksThrough) return true
  return remark.at === state.remarksThrough && !state.remarkIdsAtWatermark.includes(remark.id)
}

const LIST_LIMIT = 10
const EXCERPT_LENGTH = 200

export const PULL_REQUEST_ENDED_NOTE =
  'If your reply asks the user a question or leaves work unfinished, call solus_session_organize with action unsettle before you reply. Otherwise the ended pull request can settle this session when your turn ends, and the user can miss your reply. If nothing is left, let it settle.'

export function wakeText(
  pullRequest: Pick<PullRequest, 'number' | 'url' | 'headSha'>,
  news: WatchNews[],
  end: 'merged' | 'closed' | 'remark-limit' | 'unreadable' | null,
): string {
  const label = `pull request #${pullRequest.number} (${pullRequest.url})`
  if (end === 'unreadable') {
    return `Solus stopped watching ${label} because it could not read it from the code host several times in a row. Check it yourself, and call watch_pull_request to watch it again.`
  }
  const lines = [`Update on ${label}, which Solus is watching for you (head ${pullRequest.headSha.slice(0, 7)}):`, '']
  for (const item of news) lines.push(...newsLines(item))
  lines.push('')
  if (end === 'merged') {
    lines.push('- The pull request merged. Solus stopped watching it.')
    lines.push('Report the merge and any remaining work to the user.', PULL_REQUEST_ENDED_NOTE)
  } else if (end === 'closed') {
    lines.push('The pull request was closed, so Solus stopped watching it. If it is reopened, call watch_pull_request to watch it again.', PULL_REQUEST_ENDED_NOTE)
  } else if (end === 'remark-limit') {
    lines.push(`Solus stopped watching after ${REMARK_ONLY_WAKE_LIMIT} updates in a row that were only comments. Act on these, then call watch_pull_request to watch it again if you still need to.`)
  } else {
    lines.push('Look into each item and act on it. Then end your turn: Solus wakes you again when something changes. Before you hand the work back, call watch_pull_request with watching=false.')
  }
  return lines.join('\n')
}

function newsLines(item: WatchNews): string[] {
  switch (item.kind) {
    case 'checks-failed':
      return [`- Checks failed:`, ...limited(item.checks.map((check) =>
        `  - ${check.name}${check.appName ? ` (${check.appName})` : ''}: ${check.conclusion}${check.detailsUrl ? ` — ${check.detailsUrl}` : ''}`))]
    case 'checks-awaiting-approval':
      return [`- Checks wait for a maintainer to approve the workflow run. They have not failed. Do not push to work around this: Solus wakes you when they finish.`, ...limited(item.checks.map((check) =>
        `  - ${check.name}${check.appName ? ` (${check.appName})` : ''}${check.detailsUrl ? ` — ${check.detailsUrl}` : ''}`))]
    case 'checks-passed':
      return [`- Every check that gates the merge passed: ${item.checks.slice(0, LIST_LIMIT).join(', ')}${item.checks.length > LIST_LIMIT ? `, and ${item.checks.length - LIST_LIMIT} more` : ''}.`]
    case 'all-checks-passed':
      return [`- Every other check has now finished and passed too: ${item.checks.slice(0, LIST_LIMIT).join(', ')}${item.checks.length > LIST_LIMIT ? `, and ${item.checks.length - LIST_LIMIT} more` : ''}.`]
    case 'no-checks':
      return [`- No checks have reported on this head after ${item.minutes} minutes. None may be configured to run on this change; this does not mean CI passed.`]
    case 'conflicting':
      return ['- The branch now conflicts with its base.']
    case 'closed':
      return ['- The pull request was closed without merging.']
    case 'remarks':
      return [`- New comments and reviews:`, ...limited(item.remarks.map((remark) => {
        const where = remark.path ? ` on ${remark.path}` : ''
        const link = remark.url ? ` — ${remark.url}` : ''
        return `  - ${remark.author}${where}: ${excerpt(remark.body)}${link}`
      }))]
  }
}

function limited(lines: string[]): string[] {
  return lines.length <= LIST_LIMIT ? lines : [...lines.slice(0, LIST_LIMIT), `  - and ${lines.length - LIST_LIMIT} more`]
}

function excerpt(body: string): string {
  const text = plainText(body)
  if (!text) return '(no text)'
  return text.length <= EXCERPT_LENGTH ? `"${text}"` : `"${cutText(text, EXCERPT_LENGTH - 1)}…"`
}

export function plainText(body: string): string {
  return body
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<\/?[a-z][\w:-]*(?:\s[^>]*)?\/?>/gi, ' ')
    .replace(/^[ \t]*(?:```|~~~).*$/gm, ' ')
    .replace(/^[ \t]*(?:>[ \t]*)*(?:#{1,6}[ \t]+|[-*+][ \t]+|\d+[.)][ \t]+)?(?:\[![A-Z]+\][ \t]*)?/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|~~/g, '')
    .replace(/(^|[\s(])[*_](?=\S)([^*_]*?\S)[*_](?=[\s).,:;!?|]|$)/gm, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
}
