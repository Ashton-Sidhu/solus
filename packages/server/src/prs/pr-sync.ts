import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { NumberedPrChecksSummary } from '@solus/contracts/checks-rpc-types'
import type { PrInterest, PrSyncChange, PullRequest, RepoRef } from '@solus/contracts/providers'
import { getDatabase } from '../db/database'
import { createLogger } from '../logger'
import { ANY_ORGANIZATION } from '../admission/principal'
import { completeTasksForMergedPullRequest } from '../data/tasks/done-on-merge'
import { onPullRequestWatchesChanged } from '../data/sessions/pull-request-watches'
import { settleSessionsWithEndedPullRequests } from '../data/sessions/session-settlement'
import { readPrLinkInterests, recordPullRequestObservation } from '../data/tasks/task-links'
import { onTasksChanged } from '../data/tasks/task-store'
import { sessionRecordsFor } from '../data/tasks/host-records'
import {
  linkSessionPullRequest,
  onSessionPullRequestsChanged,
  sessionKnowsPullRequest,
} from '../data/sessions/session-pull-requests'
import { runAsync } from '../git/exec'
import { readUnpublishedCheck, type UnpublishedCheck } from '../git/git-helpers'
import { getDefaultBranchLocal } from '../git/worktree-manager'
import { attachReviewAttention } from '../transport/handlers/review-attention'
import { GitHubRateLimitedError } from '../providers/github/rate-limit'
import { asBackgroundWork } from '../providers/github/request-budget'
import { PullRequestHead } from '@solus/contracts/repository-key'
import { codeHostFor, pushHeadFor, type CodeHost } from './code-host'
import { prIndex, repoKeyOf } from './pr-index'
import { liveCheckouts, liveTaskSessions, sessionLinkInterests, type LiveCheckout, type LiveTaskSessions } from './pr-sync-interest'
import { withBranchRules } from './pull-request'
import { HOST_SCOPE } from '../execution/seats/acting-identity'
import { requireActingScope, withActingScope, withUserScope, type ActingScope } from '../connection-credentials/acting-scope'

const log = createLogger('main', 'pr-sync')
const CLOCK_MS = 5_000
const REPOSITORY_MS = 60_000
const CLOSED_MS = 15 * 60_000
const CLOSED_QUIET_MS = 24 * 60 * 60_000
const REVIEW_MS = 15_000
const CHECKS_IN_FLIGHT_MS = 10_000
const TASK_INTEREST_MS = 60_000
const IDLE_INTEREST_MS = 5 * 60_000
const FAILURE_BACKOFF_MS = 5 * 60_000
const NO_CODE_HOST_MS = 5 * 60_000
const PUSH_HEAD_MS = 5 * 60_000

type PrRecord = { result: 'found'; pullRequest: PullRequest } | { result: 'missing' }

interface TaskInterest {
  host: CodeHost
  organizationId?: string
  scopes: Set<string>
  linked: Set<number>
  open: Set<number>
  merged: Map<number, string>
  heads: Map<string, HeadOwners>
}

interface HeadOwners {
  head: PullRequestHead
  sessions: Array<{ sessionId: string; branch: string }>
}

export type SyncInterest = Exclude<PrInterest, { kind: 'branch' }> | { kind: 'head'; head: PullRequestHead }

interface ClientInterest {
  host: CodeHost
  owners: Map<string, SyncInterest[]>
  scope: ActingScope
}


interface Wanted {
  numbers: Set<number>
  shownNumbers: Set<number>
  review: Set<number>
  needsReview: boolean
  heads: Map<string, PullRequestHead>
  clientsListening: boolean
}

interface RepositorySync {
  host: CodeHost
  records: Map<number, PrRecord>
  byHead: Map<string, number>
  linkedHeads: Set<string>
  headsLookedUpAt: Map<string, number>
  headsRefreshDue: boolean
  nextAt: number
  numbersAt: number
  closedNumbersAt: number
  reread: Set<number>
  checks: Map<number, string>
  checksInFlight: boolean
  needsReview: number[] | null
}

interface Observation {
  number: number
  pullRequest: PullRequest | null
  isNews: boolean
}

interface RepositoryRun {
  key: string
  organizationId?: string
  sync: RepositorySync
  wanted: Wanted
  heldBefore: Set<number>
  observations: Map<number, Observation>
  seen: Set<number>
  checks: NumberedPrChecksSummary[]
  stopped: boolean
  listChanged: boolean
}

export interface PrSyncDeps {
  publish: (change: PrSyncChange, organizationId?: string) => void
  isSessionBusy?: (sessionId: string) => boolean
  codeHost?: (projectScope: string) => Promise<CodeHost | null>
  now?: () => number
  liveCheckouts?: (now: number, ofLiveTasks: LiveTaskSessions) => Promise<LiveCheckout[]>
  /** Set by a server of many organizations. Each one then syncs a repository apart, as this person of its own, and learns only what they read. */
  organizationReader?: (organizationId: string, repository: string) => string | null
  sessionCheckout?: (sessionId: string) => string | null
  checkoutState?: (checkout: string) => Promise<string | null>
  defaultBranch?: (checkout: string) => Promise<string>
  pushHead?: (host: CodeHost, scope: string, branch: string, folderCheck?: Promise<UnpublishedCheck | null>) => Promise<PullRequestHead | null>
  pollsForInterest?: boolean
}

export class PrSync {
  private readonly repositories = new Map<string, RepositorySync>()
  private readonly clientInterests = new Map<string, ClientInterest>()
  private readonly rateLimitedUntil = new Map<string, number>()
  private taskInterests = new Map<string, TaskInterest>()
  private taskInterestsAt = 0
  private readonly endedTurns = new Set<string>()
  private readonly codeHost: NonNullable<PrSyncDeps['codeHost']>
  private readonly isSessionBusy: NonNullable<PrSyncDeps['isSessionBusy']>
  private readonly liveCheckouts: NonNullable<PrSyncDeps['liveCheckouts']>
  private readonly sessionCheckout: NonNullable<PrSyncDeps['sessionCheckout']>
  private readonly checkoutState: NonNullable<PrSyncDeps['checkoutState']>
  private readonly defaultBranch: NonNullable<PrSyncDeps['defaultBranch']>
  private readonly pushHead: NonNullable<PrSyncDeps['pushHead']>
  private readonly now: () => number
  private readonly checkoutStates = new Map<string, string>()
  private readonly noCodeHostUntil = new Map<string, number>()
  private readonly pushHeads = new Map<string, { head: Promise<PullRequestHead | null>; until: number }>()
  private settleDue = true
  private isStarted = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopHearing: Array<() => void> = []
  private running: Promise<void> | null = null
  private rerun = false

  constructor(private readonly deps: PrSyncDeps) {
    this.codeHost = deps.codeHost ?? codeHostFor
    this.isSessionBusy = deps.isSessionBusy ?? (() => false)
    this.liveCheckouts = deps.liveCheckouts ?? liveCheckouts
    this.sessionCheckout = deps.sessionCheckout ?? ((sessionId) => sessionRecordsFor([sessionId]).get(sessionId)?.checkout_path ?? null)
    this.checkoutState = deps.checkoutState ?? checkoutState
    this.defaultBranch = deps.defaultBranch ?? getDefaultBranchLocal
    this.pushHead = deps.pushHead ?? pushHeadFor
    this.now = deps.now ?? Date.now
  }

  start(): void {
    if (this.isStarted) return
    this.isStarted = true
    this.stopHearing = [
      prIndex.onRead((repo, read) => {
        if (read.kind === 'pull-request') this.hearRead(repo, read.pullRequest)
        else if (read.kind === 'needs-review') this.hearNeedsReview(repo, read.viewer, read.rows)
      }),
      onTasksChanged(() => this.hearLinksChanged()),
      onSessionPullRequestsChanged(() => this.hearLinksChanged()),
      onPullRequestWatchesChanged(() => this.hearLinksChanged()),
    ]
    this.armClock(this.now() + CLOCK_MS)
  }

  stop(): void {
    this.isStarted = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    for (const stopHearing of this.stopHearing) stopHearing()
    this.stopHearing = []
  }

  private tickInBackground(): void {
    void asBackgroundWork(() => this.tick())
  }

  private scheduleClock(): void {
    if (!this.isStarted) return
    if (!this.repositories.size) {
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
      if (this.deps.pollsForInterest) this.armClock(this.taskInterestsAt)
      return
    }
    let dueAt = this.taskInterestsAt
    for (const sync of this.repositories.values()) {
      dueAt = Math.min(dueAt, Math.max(sync.nextAt, this.rateLimitedUntil.get(sync.host.repo.host) ?? 0))
    }
    this.armClock(dueAt)
  }

  private armClock(dueAt: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.tickInBackground()
    }, Math.max(CLOCK_MS, dueAt - this.now()))
    this.timer.unref?.()
  }

  private hearLinksChanged(): void {
    this.settleDue = true
    if (this.repositories.size) return
    this.taskInterestsAt = 0
    this.tickInBackground()
  }

  private hearRead(repo: RepoRef, pullRequest: PullRequest): void {
    const sync = this.repositories.get(repoKeyOf(repo).toLowerCase())
    const record = sync?.records.get(pullRequest.number)
    if (!sync || record?.result !== 'found' || record.pullRequest.state === pullRequest.state) return
    sync.reread.add(pullRequest.number)
    sync.nextAt = 0
    this.tickInBackground()
  }

  private hearNeedsReview(repo: RepoRef, viewer: string, answer: PullRequest[]): void {
    const sync = this.repositories.get(repoKeyOf(repo).toLowerCase())
    if (sync) this.keepNeedsReview(sync, viewer, answer)
  }

  private keepNeedsReview(sync: RepositorySync, viewer: string, answer: PullRequest[]): void {
    const rows = attachReviewAttention(answer, viewer)
      .filter((pullRequest) => pullRequest.needsMyReview)
      .map((pullRequest) => withHeldBranchRules(sync.host, pullRequest))
    const numbers = rows.map(({ number }) => number).sort((a, b) => a - b)
    if (sync.needsReview && sync.needsReview.join() === numbers.join()) return
    for (const row of rows) sync.records.set(row.number, { result: 'found', pullRequest: row })
    sync.needsReview = numbers
    this.deps.publish({ repo: repoKeyOf(sync.host.repo).toLowerCase(), pullRequests: rows, missing: [], checks: [], needsReview: numbers })
  }

  tick(): Promise<void> {
    if (this.running) {
      this.rerun = true
      return this.running
    }
    const run = withActingScope(HOST_SCOPE, () => this.runTick()).catch((error) => {
      log.warn('pr_sync_tick_failed', { error: String(error) })
    }).finally(() => {
      this.running = null
      if (!this.rerun) {
        this.scheduleClock()
        return
      }
      this.rerun = false
      return this.tick()
    })
    this.running = run
    return run
  }

  setInterest(ownerId: string, host: CodeHost, interests: SyncInterest[]): PrSyncChange {
    const key = repoKeyOf(host.repo).toLowerCase()
    const scope = requireActingScope('pull request sync')
    const entry = this.clientInterests.get(key) ?? { host, owners: new Map<string, SyncInterest[]>(), scope }
    entry.scope = scope
    if (interests.length) {
      entry.owners.set(ownerId, interests)
      this.clientInterests.set(key, entry)
    } else {
      entry.owners.delete(ownerId)
      if (!entry.owners.size) this.clientInterests.delete(key)
    }
    const sync = this.syncFor(key, host)
    if (interests.some((interest) => !isAnswered(sync, interest))) {
      sync.nextAt = 0
      void this.tick()
    } else if (!this.running) this.scheduleClock()
    return snapshotOf(key, sync, interests)
  }

  async turnEnded(sessionId: string): Promise<void> {
    this.endedTurns.add(sessionId)
    this.taskInterestsAt = 0
    this.settleDue = true
    this.tickInBackground()
    const checkout = this.sessionCheckout(sessionId)
    if (!checkout || !await this.checkoutMoved(checkout)) return
    const host = await this.codeHost(checkout).catch(() => null)
    if (host) this.publishListChanged(host.repo)
  }

  private async checkoutMoved(checkout: string): Promise<boolean> {
    const state = await this.checkoutState(checkout).catch(() => null)
    const previous = this.checkoutStates.get(checkout)
    if (state === null) {
      this.checkoutStates.delete(checkout)
      return true
    }
    this.checkoutStates.set(checkout, state)
    return state !== previous
  }

  private publishListChanged(repo: RepoRef): void {
    prIndex.invalidateListings(repo)
    this.deps.publish({ repo: repoKeyOf(repo).toLowerCase(), pullRequests: [], missing: [], checks: [], listChanged: true })
  }

  dropClients(): void {
    this.clientInterests.clear()
  }

  dropConnection(clientId: string): void {
    for (const [key, entry] of this.clientInterests) {
      for (const ownerId of entry.owners.keys()) {
        if (ownerId === clientId || ownerId.startsWith(`${clientId}#`)) entry.owners.delete(ownerId)
      }
      if (!entry.owners.size) this.clientInterests.delete(key)
    }
  }

  refresh(host: CodeHost): void {
    prIndex.invalidate(host.repo)
    const sync = this.syncFor(repoKeyOf(host.repo).toLowerCase(), host)
    sync.needsReview = null
    sync.nextAt = 0
    sync.numbersAt = 0
    sync.closedNumbersAt = 0
    sync.headsLookedUpAt.clear()
    sync.headsRefreshDue = true
    void this.tick()
  }

  async apply(host: CodeHost, answer: PullRequest): Promise<void> {
    const key = repoKeyOf(host.repo).toLowerCase()
    const pullRequest = withHeldBranchRules(host, answer)
    const sync = this.repositories.get(key)
    sync?.records.set(pullRequest.number, { result: 'found', pullRequest })
    seedIndex(host, pullRequest)
    const scopes = this.taskInterests.get(key)?.scopes ?? new Set([key])
    await recordPullRequestObservation(key, [...scopes], pullRequest.number, pullRequest)
    this.deps.publish({ repo: key, pullRequests: [pullRequest], missing: [], checks: [] })
  }

  private syncFor(key: string, host: CodeHost): RepositorySync {
    let sync = this.repositories.get(key)
    if (!sync) {
      sync = {
        host, records: new Map(), byHead: new Map(), linkedHeads: new Set(), headsLookedUpAt: new Map(), headsRefreshDue: false,
        nextAt: 0, numbersAt: 0, closedNumbersAt: 0, reread: new Set(), checks: new Map(), checksInFlight: false, needsReview: null,
      }
      this.repositories.set(key, sync)
    }
    return sync
  }

  private interestScanDelay(): number {
    return this.taskInterests.size || !this.deps.pollsForInterest ? TASK_INTEREST_MS : IDLE_INTEREST_MS
  }

  private async runTick(): Promise<void> {
    if (this.now() >= this.taskInterestsAt) {
      this.taskInterests = await this.readTaskInterests()
      this.taskInterestsAt = this.now() + this.interestScanDelay()
    }
    const keys = new Set([...this.taskInterests.keys(), ...this.clientInterests.keys()])
    for (const key of this.repositories.keys()) {
      if (!keys.has(key)) this.repositories.delete(key)
    }
    const endedTurns = new Set(this.endedTurns)
    this.endedTurns.clear()
    const runs: RepositoryRun[] = []
    for (const key of keys) {
      const host = this.clientInterests.get(key)?.host ?? this.taskInterests.get(key)?.host
      if (!host) continue
      const sync = this.syncFor(key, host)
      const turnEnded = [...this.taskInterests.get(key)?.heads.values() ?? []]
        .some(({ sessions }) => sessions.some(({ sessionId }) => endedTurns.has(sessionId)))
      if ((sync.nextAt > this.now() && !turnEnded) || (this.rateLimitedUntil.get(host.repo.host) ?? 0) > this.now()) continue
      runs.push({
        key, organizationId: this.taskInterests.get(key)?.organizationId, sync, wanted: this.wantedIn(key, sync, endedTurns), heldBefore: new Set(sync.records.keys()),
        observations: new Map(), seen: new Set(), checks: [], stopped: false, listChanged: false,
      })
    }
    await Promise.all(runs.map((run) => this.step(run, () => this.readHeads(run))))
    await Promise.all(runs.map((run) => this.step(run, () => this.readNumbers(run))))
    await Promise.all(runs.map((run) => this.step(run, () => this.readChecks(run))))
    for (const run of runs) await this.step(run, () => this.readNeedsReview(run))
    for (const run of runs) await this.finish(run)
    for (const { sync, wanted, stopped } of runs) {
      if (stopped) continue
      sync.nextAt = this.now() + cadenceOf(sync, wanted)
    }
    await this.settleSessions(runs.length > 0)
  }

  private async step(run: RepositoryRun, read: () => Promise<void>): Promise<void> {
    const { key, sync } = run
    if (run.stopped || (this.rateLimitedUntil.get(sync.host.repo.host) ?? 0) > this.now()) {
      run.stopped = true
      return
    }
    try {
      await this.readAsItsReader(run, read)
    } catch (error) {
      run.stopped = true
      if (error instanceof GitHubRateLimitedError) {
        sync.nextAt = error.retryAt ?? this.now() + FAILURE_BACKOFF_MS
        this.rateLimitedUntil.set(sync.host.repo.host, sync.nextAt)
        log.warn('pr_sync_rate_limited', { repository: key, retryAt: new Date(sync.nextAt).toISOString() })
        return
      }
      sync.nextAt = this.now() + FAILURE_BACKOFF_MS
      log.warn('pr_sync_repository_failed', { repository: key, error: String(error) })
    }
  }

  private readAsItsReader({ key, organizationId, sync }: RepositoryRun, read: () => Promise<void>): Promise<void> {
    const scope = this.clientInterests.get(key)?.scope
    if (scope) return withActingScope(scope, read)
    const reader = organizationId ? this.deps.organizationReader?.(organizationId, repoKeyOf(sync.host.repo)) : null
    return reader ? withUserScope(reader, read) : withActingScope(HOST_SCOPE, read)
  }

  private wantedIn(key: string, sync: RepositorySync, endedTurns: Set<string>): Wanted {
    const task = this.taskInterests.get(key)
    const clients = this.clientInterests.get(key)
    const wanted: Wanted = {
      numbers: new Set(task?.open),
      shownNumbers: new Set(),
      review: new Set(),
      needsReview: false,
      heads: new Map(),
      clientsListening: !!clients,
    }
    const wantHead = (head: PullRequestHead, turnEnded: boolean, shown: boolean): void => {
      const number = sync.byHead.get(head.key)
      const record = number === undefined ? undefined : sync.records.get(number)
      if (number !== undefined) wanted.numbers.add(number)
      if (number !== undefined && turnEnded && record?.result === 'found' && record.pullRequest.state !== 'merged') sync.reread.add(number)
      if (record?.result === 'found' && record.pullRequest.state === 'open') return
      const isNew = !sync.headsLookedUpAt.has(head.key)
      if (turnEnded || (isNew && (shown || sync.headsRefreshDue || this.deps.pollsForInterest))) wanted.heads.set(head.key, head)
    }
    for (const { head, sessions } of task?.heads.values() ?? []) {
      wantHead(head, sessions.some(({ sessionId }) => endedTurns.has(sessionId)), false)
    }
    sync.headsRefreshDue = false
    for (const interests of clients?.owners.values() ?? []) {
      for (const interest of interests) {
        if (interest.kind === 'pull-request') {
          wanted.numbers.add(interest.number)
          wanted.shownNumbers.add(interest.number)
        } else if (interest.kind === 'review') {
          wanted.numbers.add(interest.number)
          wanted.shownNumbers.add(interest.number)
          wanted.review.add(interest.number)
        } else if (interest.kind === 'head') {
          wantHead(interest.head, false, true)
          const number = sync.byHead.get(interest.head.key)
          if (number !== undefined) wanted.shownNumbers.add(number)
        } else wanted.needsReview = true
      }
    }
    return wanted
  }

  private async finish(run: RepositoryRun): Promise<void> {
    try {
      await this.readAsItsReader(run, () => this.finishRepository(run))
    } catch (error) {
      run.stopped = true
      run.sync.nextAt = this.now() + FAILURE_BACKOFF_MS
      log.warn('pr_sync_repository_failed', { repository: run.key, error: String(error) })
    }
  }

  private async finishRepository(run: RepositoryRun): Promise<void> {
    const { key, organizationId, sync, wanted, checks } = run
    const repository = repoKeyOf(sync.host.repo).toLowerCase()
    const observations = [...run.observations.values()]
    const task = this.taskInterests.get(key)
    if (task) {
      for (const { number, pullRequest } of observations) {
        if (task.linked.has(number)) await recordPullRequestObservation(repository, [...task.scopes], number, pullRequest, organizationId)
      }
    }
    const published = wanted.clientsListening ? observations : observations.filter(({ isNews }) => isNews)
    if (published.length || checks.length || run.listChanged) {
      const change: PrSyncChange = {
        repo: repository,
        pullRequests: published.flatMap(({ pullRequest }) => pullRequest ? [pullRequest] : []),
        missing: published.flatMap(({ number, pullRequest }) => pullRequest ? [] : [number]),
        checks,
      }
      if (run.listChanged) {
        prIndex.invalidateListings(sync.host.repo)
        change.listChanged = true
      }
      this.deps.publish(change, organizationId)
    }
    if (task) {
      await this.linkHeads(sync, task)
      await this.completeMerges(sync, task)
    }
  }

  private async settleSessions(hadReads: boolean): Promise<void> {
    if (!hadReads && !this.settleDue) return
    this.settleDue = false
    const settled = await settleSessionsWithEndedPullRequests(this.isSessionBusy)
    if (!settled.length) return
    log.info('pr_sync_sessions_settled', { count: settled.length })
    this.taskInterestsAt = 0
  }

  private async readHeads(run: RepositoryRun): Promise<void> {
    const { sync, wanted } = run
    if (!wanted.heads.size) return
    const { repo, provider } = sync.host
    const found = await provider.review.getPullRequestsByHead(repo, [...wanted.heads.values()])
    prIndex.hear(repo, { kind: 'rows', rows: [...found.values()].flat() })
    for (const key of wanted.heads.keys()) {
      const lookedUpBefore = sync.headsLookedUpAt.has(key)
      sync.headsLookedUpAt.set(key, this.now())
      const rows = found.get(key) ?? []
      const pullRequest = rows.find(({ state }) => state === 'open') ?? rows[0]
      if (!pullRequest) continue
      if (lookedUpBefore && sync.byHead.get(key) !== pullRequest.number) run.listChanged = true
      observe(run, pullRequest.number, pullRequest)
      sync.byHead.set(key, pullRequest.number)
    }
  }

  private async readNumbers(run: RepositoryRun): Promise<void> {
    const { sync, wanted } = run
    const isDue = this.now() >= sync.numbersAt
    const isClosedDue = this.now() >= sync.closedNumbersAt
    const numbers = [...new Set([...wanted.numbers, ...sync.reread])].filter((number) => {
      if (run.seen.has(number)) return false
      const record = sync.records.get(number)
      if (!record || sync.reread.has(number)) return true
      if (record.result !== 'found') return false
      const { state, updatedAt } = record.pullRequest
      if (state === 'open') return isDue
      return isClosedDue && state === 'closed'
        && (wanted.shownNumbers.has(number) || this.now() - Date.parse(updatedAt) < CLOSED_QUIET_MS)
    })
    const reread = new Set(sync.reread)
    sync.reread.clear()
    if (isDue) sync.numbersAt = this.now() + REPOSITORY_MS
    if (isClosedDue) sync.closedNumbersAt = this.now() + CLOSED_MS
    if (!numbers.length) return
    const { repo, provider } = sync.host
    const byDetail = await Promise.all(numbers.map((number) => reread.has(number) ? null : answerByDetail(run, number)))
    const unanswered = numbers.filter((number, index) => {
      const pullRequest = byDetail[index]
      if (pullRequest) observe(run, number, pullRequest)
      return !pullRequest
    })
    if (!unanswered.length) return
    const answers = await provider.review.getPullRequests(repo, unanswered)
    prIndex.hear(repo, { kind: 'rows', rows: [...answers.values()].flatMap((pullRequest) => pullRequest ?? []) })
    for (const [number, pullRequest] of answers) observe(run, number, pullRequest)
  }

  private async readChecks(run: RepositoryRun): Promise<void> {
    const { sync, wanted } = run
    const numbers = [...wanted.review].filter((number) => {
      const record = sync.records.get(number)
      return record?.result === 'found' && (record.pullRequest.state === 'open' || !sync.checks.has(number))
    })
    if (!numbers.length) {
      sync.checksInFlight = false
      return
    }
    const { repo, provider } = sync.host
    const summaries = await provider.review.listChecks(repo, numbers)
    prIndex.absorbChecks(repo, provider, summaries)
    sync.checksInFlight = summaries.some(({ summary }) => summary.inFlight)
    run.checks = summaries.filter((summary) => {
      const json = JSON.stringify(summary.summary)
      if (sync.checks.get(summary.number) === json) return false
      sync.checks.set(summary.number, json)
      return true
    })
  }

  private async readNeedsReview(run: RepositoryRun): Promise<void> {
    const { sync, wanted } = run
    if (!wanted.needsReview || sync.needsReview !== null) return
    const { repo, provider } = sync.host
    const viewer = await provider.review.getViewer(repo)
    this.keepNeedsReview(sync, viewer, await prIndex.listNeedsReview(repo, provider, viewer))
  }

  private async linkHeads(sync: RepositorySync, task: TaskInterest): Promise<void> {
    for (const [key, owners] of task.heads) {
      const number = sync.byHead.get(key)
      const record = number === undefined ? undefined : sync.records.get(number)
      if (record?.result !== 'found' || sync.linkedHeads.has(`${key}#${number}`)) continue
      await this.linkHeadOwners(record.pullRequest, owners)
      sync.linkedHeads.add(`${key}#${number}`)
    }
  }

  private async completeMerges(sync: RepositorySync, task: TaskInterest): Promise<void> {
    const merged = new Map(task.merged)
    for (const number of task.open) {
      const record = sync.records.get(number)
      if (record?.result === 'found' && record.pullRequest.state === 'merged') {
        merged.set(number, record.pullRequest.updatedAt)
      }
    }
    for (const [number, mergedAt] of merged) {
      for (const scope of task.scopes) {
        await completeTasksForMergedPullRequest(task.organizationId ?? ANY_ORGANIZATION, scope, number, {
          mergedAt,
          isSessionBusy: this.isSessionBusy,
        })
      }
    }
  }

  private async linkHeadOwners(pullRequest: PullRequest, owners: HeadOwners): Promise<void> {
    const repositoryKey = repoKeyOf(pullRequest.baseRepo)
    const live = new Set((await this.liveCheckouts(this.now(), await liveTaskSessions()))
      .map((checkout) => `${checkout.sessionId}\0${checkout.branch}`))
    for (const { sessionId, branch } of owners.sessions) {
      if (!live.has(`${sessionId}\0${branch}`)) continue
      if (await sessionKnowsPullRequest(sessionId, repositoryKey, pullRequest.number)) continue
      await linkSessionPullRequest(sessionId, {
        url: pullRequest.url, title: pullRequest.title, source: 'branch', by: { kind: 'system' },
      })
    }
  }

  private async readTaskInterests(): Promise<Map<string, TaskInterest>> {
    const hosts = new Map<string, CodeHost | null>()
    const hostFor = async (scope: string): Promise<CodeHost | null> => {
      if (!hosts.has(scope)) {
        if ((this.noCodeHostUntil.get(scope) ?? 0) > this.now()) return null
        const host = await this.codeHost(scope).catch((error) => {
          log.warn('pr_sync_scope_unresolved', { projectRoot: scope, error: String(error) })
          return null
        })
        if (host) this.noCodeHostUntil.delete(scope)
        else this.noCodeHostUntil.set(scope, this.now() + NO_CODE_HOST_MS)
        hosts.set(scope, host)
      }
      return hosts.get(scope) ?? null
    }
    const interests = new Map<string, TaskInterest>()
    const organizationReader = this.deps.organizationReader
    const keyOf = (host: CodeHost, organizationId?: string): string => {
      const repository = repoKeyOf(host.repo).toLowerCase()
      return organizationReader ? `${repository}\0${organizationId}` : repository
    }
    const interestFor = (host: CodeHost, organizationId?: string): TaskInterest => {
      const key = keyOf(host, organizationId)
      let interest = interests.get(key)
      if (!interest) {
        interest = { host, organizationId: organizationReader && organizationId, scopes: new Set([repoKeyOf(host.repo).toLowerCase()]), linked: new Set(), open: new Set(), merged: new Map(), heads: new Map() }
        interests.set(key, interest)
      }
      return interest
    }

    const ofLiveTasks = await liveTaskSessions()
    const links = [
      ...await readPrLinkInterests(getDatabase(), ANY_ORGANIZATION, !!organizationReader),
      ...await sessionLinkInterests(ofLiveTasks.sessionIds),
    ]
    for (const link of links) {
      if (!link.isActive || link.state === 'missing') continue
      const host = await hostFor(link.projectScope)
      if (!host) continue
      const interest = interestFor(host, link.organizationId)
      if (link.state !== 'merged') interest.open.add(link.number)
      else if (link.updatedAt) interest.merged.set(link.number, link.updatedAt)
    }
    const defaultBranches = new Map<string, Promise<string | null>>()
    const defaultBranchFor = (scope: string): Promise<string | null> => {
      if (!isAbsolute(scope)) return Promise.resolve(null)
      let branch = defaultBranches.get(scope)
      if (!branch) {
        branch = this.defaultBranch(scope).catch(() => null)
        defaultBranches.set(scope, branch)
      }
      return branch
    }
    for (const [key, { until }] of this.pushHeads) {
      if (until <= this.now()) this.pushHeads.delete(key)
    }
    const folderCheckFor = folderUnpublishedChecks()
    const headFor = (host: CodeHost, scope: string, branch: string, turnEnded: boolean): Promise<PullRequestHead | null> => {
      const key = `${scope}\0${branch}`
      const known = this.pushHeads.get(key)
      if (known && !turnEnded) return known.head
      // A turn can push its branch after this scan listed the refs, so its branch is asked alone.
      const check = turnEnded ? undefined : folderCheckFor(scope)
      const head = this.pushHead(host, scope, branch, check).catch((): PullRequestHead | null => new PullRequestHead(host.repo, branch))
      this.pushHeads.set(key, { head, until: this.now() + PUSH_HEAD_MS })
      return head
    }
    for (const { organizationId, projectScope, branch, sessionId } of await this.liveCheckouts(this.now(), ofLiveTasks)) {
      if (branch === await defaultBranchFor(projectScope)) continue
      const host = await hostFor(projectScope)
      if (!host) continue
      const head = await headFor(host, projectScope, branch, this.endedTurns.has(sessionId))
      if (!head) continue
      const heads = interestFor(host, organizationId).heads
      const owners = heads.get(head.key) ?? { head, sessions: [] }
      owners.sessions.push({ sessionId, branch })
      heads.set(head.key, owners)
    }
    for (const link of links) {
      const host = await hostFor(link.projectScope)
      const interest = host ? interests.get(keyOf(host, link.organizationId)) : undefined
      if (!interest) continue
      interest.scopes.add(link.projectScope)
      interest.linked.add(link.number)
    }
    if (organizationReader) {
      for (const [key, { host, organizationId }] of interests) {
        if (!organizationId || !organizationReader(organizationId, repoKeyOf(host.repo))) interests.delete(key)
      }
    }
    return interests
  }
}

function folderUnpublishedChecks(): (scope: string) => Promise<UnpublishedCheck | null> | undefined {
  const checks = new Map<string, Promise<UnpublishedCheck | null>>()
  return (scope) => {
    if (!isAbsolute(scope)) return undefined
    const check = checks.get(scope) ?? readUnpublishedCheck(scope)
    checks.set(scope, check)
    return check
  }
}

async function answerByDetail(run: RepositoryRun, number: number): Promise<PullRequest | null> {
  const { repo, provider } = run.sync.host
  const detail = prIndex.recentDetail(repo, number, REPOSITORY_MS)
    ?? (run.wanted.review.has(number) && !run.sync.records.has(number) ? prIndex.pullRequest(repo, provider, number).read() : null)
  return detail ? detail.catch(() => null) : null
}

async function checkoutState(checkout: string): Promise<string | null> {
  const refs = await runAsync('git', ['rev-parse', 'HEAD', '--remotes'], checkout).catch(() => null)
  return refs === null ? null : createHash('sha1').update(refs).digest('hex')
}

function observe(run: RepositoryRun, number: number, row: PullRequest | null): void {
  const { sync } = run
  const pullRequest = row && withHeldBranchRules(sync.host, row)
  const previous = sync.records.get(number)
  run.seen.add(number)
  sync.records.set(number, pullRequest ? { result: 'found', pullRequest } : { result: 'missing' })
  const head = pullRequest && PullRequestHead.of(pullRequest).key
  if (pullRequest && head && (!sync.byHead.has(head) || pullRequest.state === 'open')) sync.byHead.set(head, number)
  if (previous && !recordChanged(previous, pullRequest)) return
  if (pullRequest) seedIndex(sync.host, pullRequest)
  run.observations.set(number, { number, pullRequest, isNews: run.heldBefore.has(number) })
}

function cadenceOf(sync: RepositorySync, wanted: Wanted): number {
  const openReview = [...wanted.review].some((number) => {
    const record = sync.records.get(number)
    return record?.result === 'found' && record.pullRequest.state === 'open'
  })
  if (!openReview) return REPOSITORY_MS
  return sync.checksInFlight ? CHECKS_IN_FLIGHT_MS : REVIEW_MS
}

function isAnswered(sync: RepositorySync, interest: SyncInterest): boolean {
  if (interest.kind === 'pull-request') return sync.records.has(interest.number)
  if (interest.kind === 'review') return sync.records.has(interest.number) && sync.checks.has(interest.number)
  if (interest.kind === 'head') return sync.byHead.has(interest.head.key) || sync.headsLookedUpAt.has(interest.head.key)
  return sync.needsReview !== null
}

function snapshotOf(key: string, sync: RepositorySync, interests: SyncInterest[]): PrSyncChange {
  const numbers = new Set<number>()
  for (const interest of interests) {
    if (interest.kind === 'pull-request' || interest.kind === 'review') numbers.add(interest.number)
    else if (interest.kind === 'head') {
      const number = sync.byHead.get(interest.head.key)
      if (number !== undefined) numbers.add(number)
    } else if (interest.kind === 'needs-review') for (const number of sync.needsReview ?? []) numbers.add(number)
  }
  const change: PrSyncChange = { repo: key, pullRequests: [], missing: [], checks: [] }
  for (const number of numbers) {
    const record = sync.records.get(number)
    if (record?.result === 'found') change.pullRequests.push(withHeldBranchRules(sync.host, record.pullRequest))
    else if (record?.result === 'missing') change.missing.push(number)
  }
  const review = new Set(interests.flatMap((interest) => interest.kind === 'review' ? [interest.number] : []))
  change.checks = prIndex.checksFor(sync.host.repo, [...review])
  if (sync.needsReview && interests.some((interest) => interest.kind === 'needs-review')) {
    change.needsReview = sync.needsReview
  }
  return change
}

function withHeldBranchRules({ repo }: CodeHost, row: PullRequest): PullRequest {
  return withBranchRules(row, prIndex.lastRead(repoKeyOf(repo), row.number))
}

function seedIndex({ repo, provider }: CodeHost, pullRequest: PullRequest): void {
  const entity = prIndex.pullRequest(repo, provider, pullRequest.number)
  const known = entity.lastRead()
  if (!known || Date.parse(pullRequest.updatedAt) > Date.parse(known.updatedAt) ||
    (known.updatedAt === pullRequest.updatedAt && queueChanged(known, pullRequest))) entity.seed(pullRequest)
}

function queueChanged(previous: PullRequest, next: PullRequest): boolean {
  return previous.mergeQueue?.required !== next.mergeQueue?.required ||
    previous.mergeQueue?.entry?.position !== next.mergeQueue?.entry?.position ||
    previous.mergeQueue?.entry?.state !== next.mergeQueue?.entry?.state
}

function recordChanged(previous: PrRecord, next: PullRequest | null): boolean {
  if (previous.result === 'missing' || !next) return previous.result !== (next ? 'found' : 'missing')
  return previous.pullRequest.updatedAt !== next.updatedAt || previous.pullRequest.state !== next.state || queueChanged(previous.pullRequest, next)
}
