import { subjectKey, type NotificationSubjectOf } from '@solus/contracts/notifications'
import type { PullRequest, RepoRef } from '@solus/contracts/providers'
import { captureActingScope } from '../connection-credentials/acting-scope'
import { notify, resolve } from '../data/notifications/store'
import {
  readRepositoryFacts,
  saveRepositoryFacts,
  type FactsOwner,
  type PullRequestFacts,
  type RepositoryFacts,
} from '../data/notifications/pull-request-facts'
import { watchedPullRequests } from '../data/sessions/pull-request-watches'
import { getDatabase, type Db } from '../db/database'
import { hostUserKey, isHostUserKey } from '../host/host-user'
import { LOCAL_ORGANIZATION_ID, machineKind } from '../host/machine-kind'
import { createLogger } from '../logger'
import { prIndex, repoKeyOf, type PrRead } from './pr-index'
import {
  leaveNeedsReview,
  readChecks,
  readPullRequest,
  readRemarks,
  type PullRequestStep,
  type ReadContext,
  type ReadOutcome,
} from './pull-request-event-rules'

const log = createLogger('notifications', 'pull-request-events.ts')

const ownWrites = new Set<string>()

export async function duringOwnWrite<T>(repo: RepoRef, number: number, write: () => Promise<T>): Promise<T> {
  const key = pullRequestKey(repo, number)
  ownWrites.add(key)
  try {
    return await write()
  } finally {
    ownWrites.delete(key)
  }
}

interface NamedPullRequest {
  number: number
  title?: string
  url?: string
}

interface PullRequestSteps {
  pullRequest: NamedPullRequest
  steps: PullRequestStep[]
}

interface FactsChange {
  next: RepositoryFacts
  news: PullRequestSteps[]
}

export class PullRequestEvents {
  private recorded: Promise<void> = Promise.resolve()

  constructor(private readonly now: () => number = Date.now) {}

  start(): () => void {
    return prIndex.onRead((repo, read) => { void this.hear(repo, read) })
  }

  hear(repo: RepoRef, read: PrRead): Promise<void> {
    const reader = captureActingScope()?.personKey ?? null
    if (machineKind() !== 'personal' || (reader !== null && !isHostUserKey(reader))) return this.recorded
    const writing = new Set(ownWrites)
    this.recorded = this.recorded.then(() => this.record(repo, read, writing)).catch((error) => {
      log.warn('pull_request_events_failed', { repository: repoKeyOf(repo), read: read.kind, error: error instanceof Error ? error.message : String(error) })
    })
    return this.recorded
  }

  private async record(repo: RepoRef, read: PrRead, writing: ReadonlySet<string>): Promise<void> {
    const viewer = viewerOf(read)
    if (!viewer) return
    const repository = repoKeyOf(repo).toLowerCase()
    const owner: FactsOwner = { viewer: viewer.toLowerCase(), repository, userKey: hostUserKey() }
    const { facts, savedAt } = await readRepositoryFacts(getDatabase(), owner)
    const watched = await watchedPullRequests(repository)
    const contextOf = (number: number): ReadContext => ({
      viewer, agentWatches: watched.has(number), needsReviewRead: facts.needsReviewRead,
      isOwnWrite: writing.has(pullRequestKey(repo, number)), savedAt, now: this.now(),
    })
    const { next, news } = readFacts(facts, read, contextOf)
    if (!news.length && JSON.stringify(next) === JSON.stringify(facts)) return
    const at = Math.max(this.now(), savedAt + 1)
    await getDatabase().transaction(async (tx) => {
      await saveRepositoryFacts(tx, owner, next, at)
      await write(tx, repo, owner.userKey, news, at)
    })
  }
}

function pullRequestKey(repo: RepoRef, number: number): string {
  return `${repoKeyOf(repo).toLowerCase()}#${number}`
}

function viewerOf(read: PrRead): string | undefined {
  switch (read.kind) {
    case 'needs-review': return read.viewer
    case 'rows': return read.rows[0]?.viewer
    default: return read.pullRequest.viewer
  }
}

function readFacts(facts: RepositoryFacts, read: PrRead, contextOf: (number: number) => ReadContext): FactsChange {
  const held = new Map(facts.pullRequests.map((entry) => [entry.number, entry]))
  const news: PullRequestSteps[] = []
  const keep = (pullRequest: NamedPullRequest, { next, steps }: ReadOutcome) => {
    if (next) held.set(pullRequest.number, next)
    else held.delete(pullRequest.number)
    if (steps.length) news.push({ pullRequest, steps })
  }
  const readRow = (row: PullRequest) => keep(row, readPullRequest(held.get(row.number), row, contextOf(row.number)))
  const readHeld = (pullRequest: PullRequest, outcome: (entry: PullRequestFacts, context: ReadContext) => ReadOutcome) => {
    const entry = held.get(pullRequest.number)
    if (entry) keep(pullRequest, outcome(entry, contextOf(pullRequest.number)))
  }
  switch (read.kind) {
    case 'pull-request':
      readRow(read.pullRequest)
      break
    case 'rows':
      read.rows.forEach(readRow)
      break
    case 'checks':
      readHeld(read.pullRequest, (entry, context) => readChecks(entry, read.summary, context))
      break
    case 'remarks':
      readHeld(read.pullRequest, (entry, context) => readRemarks(entry, read.conversation, read.threads, context))
      break
    case 'needs-review': {
      read.rows.forEach(readRow)
      const listed = new Set(read.rows.map((row) => row.number))
      for (const entry of held.values()) {
        if (listed.has(entry.number)) held.set(entry.number, { ...entry, isListed: true })
        else if (entry.isListed) keep({ number: entry.number }, leaveNeedsReview(entry, read.viewer))
      }
    }
  }
  return { next: { needsReviewRead: facts.needsReviewRead || read.kind === 'needs-review', pullRequests: [...held.values()] }, news }
}

async function write(tx: Db, repo: RepoRef, recipient: string, news: readonly PullRequestSteps[], at: number): Promise<void> {
  let createdAt = at
  for (const { pullRequest: { number, title, url }, steps } of news) {
    const pr = { host: repo.host, owner: repo.owner, repo: repo.repo, number }
    const subject: NotificationSubjectOf<'pull-request'> = { kind: 'pull-request', pr: url ? { ...pr, url } : pr }
    for (const step of steps) {
      if (step.do === 'resolve') {
        await resolve(tx, LOCAL_ORGANIZATION_ID, subjectKey(subject), { recipients: [recipient], ...(step.kinds !== 'all' && { kinds: step.kinds }) })
        continue
      }
      await notify(tx, {
        organizationId: LOCAL_ORGANIZATION_ID, recipients: [recipient], subject, facts: step.facts, text: step.text,
        title: title ?? `${repo.owner}/${repo.repo}#${number}`,
        eventId: `${step.facts.kind}:${pullRequestKey(repo, number)}:${step.occurrence}`,
        by: { kind: 'upstream', provider: 'github' }, createdAt: createdAt++,
      })
    }
  }
}
