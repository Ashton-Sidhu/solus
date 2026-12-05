import type { PullRequest } from '@solus/contracts/providers'
import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'
import { pullRequestChipState, type PullRequestChipState } from './session-artifact-chips'

export interface PullRequestCard {
  state: PullRequestChipState | null
  stateLabel: string | null
  reference: string
  repositoryName: string
  number: number
  title: string
  author: string | null
  openedAt: number | null
  fileCount: number | null
  filesLabel: string | null
  additionsLabel: string | null
  deletionsLabel: string | null
  watch: 'watching' | 'available' | 'unavailable'
}

const STATE_LABEL = {
  open: 'Open',
  draft: 'Draft',
  merged: 'Merged',
  closed: 'Closed',
  missing: 'Missing',
} as const satisfies { [State in PullRequestChipState]: string }

export const WATCH_OFFER = 'The agent can fix failing checks and reply to review comments on this pull request.'
export const WATCHING_NOTE = 'Watching. The agent wakes when checks fail or a reviewer comments.'

const counts = new Intl.NumberFormat('en-US')

function filesLabel(files: number): string {
  return `${counts.format(files)} ${files === 1 ? 'file' : 'files'}`
}

function repositoryName(repository: string): string {
  return repository.split('/').slice(1).join('/') || repository
}

function freshRead(link: SessionPullRequestLink, pullRequest: PullRequest | null): PullRequest | null {
  if (!pullRequest || link.missing) return null
  if (link.snapshot && Date.parse(link.snapshot.updatedAt) > Date.parse(pullRequest.updatedAt)) return null
  return pullRequest
}

function readFacts(pullRequest: PullRequest | null): Pick<PullRequestCard, 'author' | 'openedAt' | 'fileCount' | 'filesLabel' | 'additionsLabel' | 'deletionsLabel'> {
  if (!pullRequest) return { author: null, openedAt: null, fileCount: null, filesLabel: null, additionsLabel: null, deletionsLabel: null }
  const files = pullRequest.changedFiles
  return {
    author: pullRequest.author || null,
    openedAt: Date.parse(pullRequest.createdAt) || null,
    fileCount: files,
    filesLabel: files === null ? null : filesLabel(files),
    additionsLabel: `+${counts.format(pullRequest.additions)}`,
    deletionsLabel: `−${counts.format(pullRequest.deletions)}`,
  }
}

export function pullRequestCard(link: SessionPullRequestLink, pullRequest: PullRequest | null): PullRequestCard {
  const read = freshRead(link, pullRequest)
  const state = read
    ? (read.state === 'open' && read.draft ? 'draft' : read.state)
    : pullRequestChipState(link)
  const isWatchable = state !== 'merged' && state !== 'closed' && state !== 'missing'
  return {
    state,
    stateLabel: state ? STATE_LABEL[state] : null,
    reference: `${repositoryName(link.repository)} #${link.number}`,
    repositoryName: repositoryName(link.repository),
    number: link.number,
    title: read?.title || link.title || `#${link.number}`,
    ...readFacts(pullRequest),
    watch: link.watch ? 'watching' : isWatchable ? 'available' : 'unavailable',
  }
}

export interface PullRequestGroupSummary {
  title: string
  filesLabel: string | null
}

export function pullRequestGroupSummary(cards: readonly PullRequestCard[]): PullRequestGroupSummary {
  const isCounted = cards.every((card) => card.fileCount !== null)
  return {
    title: `${cards.length} pull requests`,
    filesLabel: isCounted ? filesLabel(cards.reduce((sum, card) => sum + (card.fileCount ?? 0), 0)) : null,
  }
}
