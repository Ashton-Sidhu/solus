import { keepEqual } from '@solus/client-core/keep-equal'
import { combinedChecksState, type PrChecksSummary } from '@solus/contracts/checks-types'
import type { ChangedFileStat } from '@solus/contracts/git-types'
import type { PrConversationItem, PrFilter, PrInterest, PrPendingWorkflowRuns, PrProjectListing, PrRef, PrStack, PrSyncChange, PrUnavailableReason, PrViewedFiles, PullRequest, PullRequestOverview, RepoRef, ReviewThread } from '@solus/contracts/providers'
import { isRepositoryKey } from '@solus/contracts/repository-key'
import type { NotificationPr } from '@solus/contracts/notification-hub'
import type { IpcContext, ProjectEntry } from '@solus/contracts/types'
import { Listeners } from '../../lib/listeners'
import { projectContext } from '../conversation/lib/ipc-context'
import type { HostConnection } from '../hosts/host-connections'
import { isGithubAuthError } from './lib/pr-presentation'
import { pullRequestRepositoryKey } from './lib/pull-request-list'
import { retainDetail, retainListing } from './lib/pull-request-retain'
import { memoryOfflineCacheDatabase, OfflineCache } from '@solus/client-core/offline-cache'
import { HostReads, IDLE, settle, shownValue, UNREACHABLE, type LoadState, type Settled } from './pull-request-reads'


export type ProjectPullRequests =
  | { kind: 'page'; projectPath: string; folderName: string; prs: PullRequest[]; hasMore: boolean; page: number; cursor: string | null }
  | { kind: 'unavailable'; projectPath: string; folderName: string; reason: PrUnavailableReason }
  | { kind: 'error'; projectPath: string; folderName: string; message: string }

export interface HostPullRequests {
  projects: ProjectPullRequests[]
  viewerLogin: string | null
}

export interface PullRequestListFilter {
  state: NonNullable<PrFilter['state']> | 'merged'
  query: string
}

export const DEFAULT_PULL_REQUEST_LIST_FILTER: PullRequestListFilter = { state: 'open', query: '' }

export interface PullRequestDetail {
  overview: PullRequestOverview
  comments: PrConversationItem[]
  threads: ReviewThread[]
  files: ChangedFileStat[]
  checks: PrChecksSummary | null
  stack: PrStack | null
  workflowRuns?: PrPendingWorkflowRuns
  missing: MissingDetailPart[]
  reading?: DetailPart[]
}

export type MissingDetailPart = 'comments' | 'threads' | 'files' | 'checks' | 'workflowRuns'
export type DetailPart = MissingDetailPart | 'overview' | 'stack'

export const FOCUS_FRESH_MS = 30_000

export interface PullRequestRef {
  hostId: string
  projectPath: string
  number: number
}

export function detailKey(ref: PullRequestRef): string {
  return `${ref.hostId}\u0000${ref.projectPath}\u0000${ref.number}`
}

function viewedKey(ref: PullRequestRef): string {
  return `${detailKey(ref)}\u0000viewed`
}

export function notificationRepositoryKey(pr: Pick<NotificationPr, 'host' | 'owner' | 'repo'>): string {
  return `${pr.host}/${pr.owner}/${pr.repo}`.toLowerCase()
}

export function projectsWithPullRequests(projects: readonly ProjectEntry[]): ProjectEntry[] {
  return projects.filter((project) => project.repositoryKey !== null)
}

function listKey(hostId: string, filter: PullRequestListFilter): string {
  return `${hostId}\u0000${filter.state}\u0000${filter.query}`
}

function hostFilter(filter: PullRequestListFilter): PrFilter {
  const state = filter.state === 'merged' ? 'closed' : filter.state
  return filter.query.trim() ? { state, query: filter.query.trim() } : { state }
}

function projectKey(hostId: string, projectPath: string): string {
  return `${hostId}\u0000${projectPath}`
}

function repositoryOfScope(scope: string): RepoRef | null {
  if (!isRepositoryKey(scope)) return null
  const match = /^([^/]+)\/([^/]+)\/([^/]+)$/.exec(scope)
  return match ? { host: match[1]!, owner: match[2]!, repo: match[3]! } : null
}

interface DetailAnswers {
  overview?: PullRequestOverview
  comments?: Settled<PrConversationItem[]>
  threads?: Settled<ReviewThread[]>
  files?: Settled<ChangedFileStat[]>
  checks?: Settled<PrChecksSummary | null>
  stack?: Settled<PrStack | null>
  workflowRuns?: Settled<PrPendingWorkflowRuns | null>
}

export function composeDetail(answers: DetailAnswers, shown: PullRequestDetail | null, listed: PullRequest | null): PullRequestDetail | null {
  const overview = answers.overview ?? shown?.overview ?? (listed ? { pullRequest: listed, commits: [], reviewers: [] } : null)
  if (!overview) return null
  const reading: DetailPart[] = []
  const missing: MissingDetailPart[] = []
  const isShown = (name: DetailPart) => shown !== null && !(shown.reading?.includes(name) ?? false)
  if (!answers.overview && !isShown('overview')) reading.push('overview')
  const part = <V>(name: DetailPart, missable: MissingDetailPart | null, answer: Settled<V> | undefined, kept: V | undefined, empty: V): V => {
    if (answer) {
      if (!answer.ok && missable) missing.push(missable)
      return answer.ok ? answer.value : empty
    }
    if (shown && isShown(name)) {
      if (missable && shown.missing.includes(missable)) missing.push(missable)
      return kept ?? empty
    }
    reading.push(name)
    return empty
  }
  const detail: PullRequestDetail = {
    overview,
    comments: part('comments', 'comments', answers.comments, shown?.comments, []),
    threads: part('threads', 'threads', answers.threads, shown?.threads, []),
    files: part('files', 'files', answers.files, shown?.files, []),
    checks: part('checks', 'checks', answers.checks, shown?.checks, null),
    stack: part('stack', null, answers.stack, shown?.stack, null),
    missing,
  }
  const workflowRuns = part('workflowRuns', 'workflowRuns', answers.workflowRuns, shown?.workflowRuns, null)
  if (workflowRuns) detail.workflowRuns = workflowRuns
  if (reading.length > 0) detail.reading = reading
  return detail
}

function isNotOlder(next: PullRequest, shown: PullRequest): boolean {
  return Date.parse(next.updatedAt) >= Date.parse(shown.updatedAt)
}

function stateShows(state: PullRequestListFilter['state'], pr: PullRequest): boolean {
  return state === 'all' || (state === 'open' ? pr.state === 'open' : pr.state !== 'open')
}

interface ProjectInterest {
  hostId: string
  projectPath: string
  byScreen: Map<symbol, readonly PrInterest[]>
  sent?: string
}

export class PullRequestDirectory {
  readonly changes = new Listeners()
  private filter: PullRequestListFilter = DEFAULT_PULL_REQUEST_LIST_FILTER
  private readonly hosts = new Map<string, LoadState<HostPullRequests>>()
  private readonly details = new Map<string, LoadState<PullRequestDetail>>()
  private readonly viewed = new Map<string, LoadState<PrViewedFiles>>()
  private readonly listFilters = new Map<string, PullRequestListFilter>()
  private readonly readAt = new Map<string, number>()
  private readonly repositories = new Map<string, string>()
  private readonly repoRefs = new Map<string, Promise<RepoRef>>()
  private readonly interests = new Map<string, ProjectInterest>()
  private readonly checksHeard = new Map<string, Settled<PrChecksSummary>>()
  private readonly linked = new Map<string, PullRequest>()
  private readonly unsent = new Set<ProjectInterest>()
  private sending = false
  private readonly listening = new Map<string, { connection: HostConnection; stop: () => void }>()
  private listsShown = 0
  private readonly reads: HostReads

  constructor(
    private readonly connectionFor: (hostId: string) => HostConnection | null,
    private readonly organizationId: () => string | null,
    cache: OfflineCache = new OfflineCache(memoryOfflineCacheDatabase()),
  ) {
    this.reads = new HostReads(this.changes, connectionFor, cache)
  }

  listFilter = (): PullRequestListFilter => this.filter

  setListFilter(filter: PullRequestListFilter): void {
    this.filter = filter
    this.changes.notify()
  }

  hostOf = (hostId: string): LoadState<HostPullRequests> => this.hosts.get(listKey(hostId, this.filter)) ?? IDLE

  detailOf = (ref: PullRequestRef): LoadState<PullRequestDetail> => this.details.get(detailKey(ref)) ?? IDLE

  viewedOf = (ref: PullRequestRef): LoadState<PrViewedFiles> => this.viewed.get(viewedKey(ref)) ?? IDLE

  async loadHosts(hostIds: readonly string[], options: { freshFor?: number } = {}): Promise<void> {
    await Promise.all(hostIds.map((hostId) => this.loadHost(hostId, options)))
  }

  async loadHost(hostId: string, options: { freshFor?: number } = {}): Promise<void> {
    const filter = this.filter
    const key = listKey(hostId, filter)
    if (this.isFresh(key, this.hosts, options.freshFor)) return
    this.listFilters.set(key, filter)
    await this.reads.read(this.hosts, key, hostId, `list:${filter.state}:${filter.query}`, async (connection, previous, show) => {
      this.listen(hostId, connection)
      const listFor = (paths: string[]) => connection.api.prListProjects(this.context(''), paths, hostFilter(filter))
      const viewerFor = (path: string) => connection.api.providerViewer(this.context(path)).then((answer) => answer.login, () => null)
      const knownPaths = previous?.projects.map((project) => project.projectPath) ?? []
      const early = knownPaths.length > 0 ? settle(listFor(knownPaths)) : null
      const earlyViewer = knownPaths.length > 0 ? viewerFor(knownPaths[0]!) : null
      const projects = projectsWithPullRequests(await connection.api.listProjects())
      if (projects.length === 0) return { projects: [], viewerLogin: null }
      for (const project of projects) this.repositories.set(projectKey(hostId, project.path), project.repositoryKey!)
      const paths = projects.map((project) => project.path)
      const sameProjects = paths.length === knownPaths.length && paths.every((path) => knownPaths.includes(path))
      const reused = early && sameProjects ? await early : null
      const listings = reused?.ok ? reused.value : await listFor(paths)
      const viewerRead = earlyViewer ?? viewerFor(paths[0]!)
      const names = new Map(projects.map((project) => [project.path, project.folderName]))
      const rows = listings.map((listing) => this.listedProject(listing, names))
      const errors = rows.filter((project) => project.kind === 'error')
      if (errors.length > 0 && errors.length === rows.length && errors.every((project) => isGithubAuthError(project.message))) {
        throw new Error(errors[0]!.message)
      }
      show({ projects: rows, viewerLogin: previous?.viewerLogin ?? null })
      return { projects: rows, viewerLogin: await viewerRead }
    }, { retain: retainListing })
    if (this.hosts.get(key)?.kind === 'loaded') this.readAt.set(key, Date.now())
  }

  async loadMore(hostId: string, projectPath: string): Promise<void> {
    const filter = this.filter
    await this.reads.read(this.hosts, listKey(hostId, filter), hostId, `list:${filter.state}:${filter.query}`, async (connection, previous) => {
      const project = previous?.projects.find((candidate) => candidate.projectPath === projectPath)
      if (!previous || project?.kind !== 'page' || !project.hasMore || !project.cursor) throw new Error('There are no more pull requests to read.')
      const next = await connection.api.prList(this.context(projectPath), hostFilter(filter), project.page + 1, project.cursor)
      const known = new Set(project.prs.map((pr) => pr.number))
      const added = next.items.filter((pr) => !known.has(pr.number))
      return {
        ...previous,
        projects: previous.projects.map((candidate) => candidate !== project ? candidate : {
          ...project,
          prs: [...project.prs, ...added],
          hasMore: next.hasMore,
          page: next.page,
          cursor: next.cursor ?? null,
        }),
      }
    }, { retain: retainListing })
  }

  async loadDetail(ref: PullRequestRef, options: { freshFor?: number; force?: boolean } = {}): Promise<void> {
    const key = detailKey(ref)
    if (this.isFresh(key, this.details, options.freshFor)) return
    await this.reads.read(this.details, key, ref.hostId, `detail:${ref.projectPath}:${ref.number}`, async (connection, previous, show) => {
      const listed = previous ? null : this.listedPullRequest(ref)
      const answers: DetailAnswers = {}
      const shown = () => shownValue(this.details.get(key) ?? IDLE)
      const compose = () => composeDetail({ ...answers, checks: this.checksHeard.get(key) }, shown(), listed)
      const answered = () => {
        const detail = compose()
        if (detail) show(detail)
      }
      if (listed) answered()
      const pr = await this.prRef(ref, connection)
      const overviewRead = connection.api.prGetOverview(pr)
      const workflowRunsRead = overviewRead.then(({ pullRequest }) =>
        pullRequest.state === 'open' && pullRequest.capabilities.actions.includes('approve-workflows')
          ? connection.api.prPendingWorkflowRuns(pr)
          : null)
      const part = <V>(read: Promise<V>, file: (value: Settled<V>) => void) => settle(read).then((value) => {
        file(value)
        answered()
      })
      await Promise.all([
        overviewRead.then((overview) => {
          answers.overview = overview
          answered()
        }),
        part(connection.api.prListComments(pr), (value) => { answers.comments = value }),
        part(connection.api.prListThreads(pr), (value) => { answers.threads = value }),
        part(connection.api.prChangedFiles(pr), (value) => { answers.files = value }),
        part(connection.api.prGetStack(pr), (value) => { answers.stack = value }),
        part(workflowRunsRead, (value) => { answers.workflowRuns = value }),
      ])
      return compose()!
    }, { share: true, force: options.force, retain: retainDetail })
    if (this.details.get(key)?.kind === 'loaded') this.readAt.set(key, Date.now())
  }

  async loadViewed(ref: PullRequestRef): Promise<void> {
    await this.reads.read(this.viewed, viewedKey(ref), ref.hostId, `viewed-files:${ref.projectPath}:${ref.number}`, async (connection) =>
      connection.api.prViewedFiles(await this.prRef(ref, connection)), { retain: keepEqual })
  }

  async locate(pr: NotificationPr, hostIds: readonly string[]): Promise<PullRequestRef | null> {
    const key = notificationRepositoryKey(pr)
    for (const hostId of hostIds) {
      const connection = this.connectionFor(hostId)
      if (!connection || connection.state.readiness !== 'ready') continue
      const projects = await connection.api.listProjects().catch(() => [])
      const project = projects.find((candidate) => candidate.repositoryKey === key)
      if (project) return { hostId, projectPath: project.path, number: pr.number }
    }
    return null
  }

  want(hostId: string, projectPath: string, interests: readonly PrInterest[]): () => void {
    const key = projectKey(hostId, projectPath)
    let interest = this.interests.get(key)
    if (!interest) {
      interest = { hostId, projectPath, byScreen: new Map() }
      this.interests.set(key, interest)
    }
    const screen = Symbol('pr-interest')
    interest.byScreen.set(screen, interests)
    this.send(interest)
    const held = interest
    return () => {
      if (!held.byScreen.delete(screen)) return
      this.send(held)
    }
  }

  wantLinked(hostId: string, repository: string, number: number): () => void {
    return this.want(hostId, repository, [{ kind: 'pull-request', number }])
  }

  linkedOf = (hostId: string, repository: string, number: number): PullRequest | null =>
    this.linked.get(`${projectKey(hostId, repository)}\u0000${number}`) ?? null

  showList(): () => void {
    this.listsShown += 1
    let shown = true
    return () => {
      if (!shown) return
      shown = false
      this.listsShown -= 1
    }
  }

  forgetHost(hostId: string): void {
    this.reads.forgetHost(this.hosts, hostId)
    this.reads.forgetHost(this.details, hostId)
    this.reads.forgetHost(this.viewed, hostId)
    for (const key of Array.from(this.linked.keys())) if (key.startsWith(`${hostId}\u0000`)) this.linked.delete(key)
    for (const key of Array.from(this.readAt.keys())) if (key.startsWith(`${hostId}\u0000`)) this.readAt.delete(key)
    for (const key of Array.from(this.checksHeard.keys())) if (key.startsWith(`${hostId}\u0000`)) this.checksHeard.delete(key)
    for (const key of Array.from(this.repoRefs.keys())) if (key.startsWith(`${hostId}\u0000`)) this.repoRefs.delete(key)
    for (const [key, interest] of Array.from(this.interests)) if (interest.hostId === hostId) this.interests.delete(key)
    this.listening.get(hostId)?.stop()
    this.listening.delete(hostId)
    this.changes.notify()
  }

  context(projectPath: string): IpcContext {
    return projectContext(projectPath, this.organizationId())
  }

  repository = (hostId: string, projectPath: string, connection = this.connectionFor(hostId)): Promise<RepoRef> => {
    const named = repositoryOfScope(projectPath)
    if (named) return Promise.resolve(named)
    const key = projectKey(hostId, projectPath)
    const kept = this.repoRefs.get(key)
    if (kept) return kept
    if (!connection) return Promise.reject(new Error(UNREACHABLE))
    const asked = connection.api.prRepository(this.context(projectPath))
    asked.catch(() => { if (this.repoRefs.get(key) === asked) this.repoRefs.delete(key) })
    this.repoRefs.set(key, asked)
    return asked
  }

  async prRef(ref: PullRequestRef, connection = this.connectionFor(ref.hostId)): Promise<PrRef> {
    return { repo: await this.repository(ref.hostId, ref.projectPath, connection), number: ref.number }
  }

  private isFresh<T>(key: string, map: Map<string, LoadState<T>>, freshFor: number | undefined): boolean {
    if (freshFor === undefined) return false
    const readAt = this.readAt.get(key)
    return readAt !== undefined && map.get(key)?.kind === 'loaded' && Date.now() - readAt < freshFor
  }

  private listedProject(listing: PrProjectListing, names: Map<string, string>): ProjectPullRequests {
    const projectPath = listing.projectRoot
    const folderName = names.get(projectPath) ?? projectPath
    if ('page' in listing) {
      const { items, hasMore, page, cursor } = listing.page
      return { kind: 'page', projectPath, folderName, prs: items, hasMore, page, cursor: cursor ?? null }
    }
    if ('unavailable' in listing) return { kind: 'unavailable', projectPath, folderName, reason: listing.unavailable }
    return { kind: 'error', projectPath, folderName, message: listing.error }
  }

  private listedPullRequest(ref: PullRequestRef): PullRequest | null {
    for (const [key, state] of this.hosts) {
      if (!key.startsWith(`${ref.hostId}\u0000`)) continue
      const project = shownValue(state)?.projects.find((entry) => entry.projectPath === ref.projectPath)
      const pr = project?.kind === 'page' ? project.prs.find((entry) => entry.number === ref.number) : undefined
      if (pr) return pr
    }
    return null
  }

  private send(interest: ProjectInterest): void {
    this.unsent.add(interest)
    if (this.sending) return
    this.sending = true
    void Promise.resolve().then(async () => {
      while (this.unsent.size > 0) {
        const batch = Array.from(this.unsent)
        this.unsent.clear()
        await Promise.all(batch.map((next) => this.sendNow(next)))
      }
    }).finally(() => { this.sending = false })
  }

  private async sendNow(interest: ProjectInterest): Promise<void> {
    const key = projectKey(interest.hostId, interest.projectPath)
    if (this.interests.get(key) !== interest) return
    const connection = this.connectionFor(interest.hostId)
    if (!connection) return
    this.listen(interest.hostId, connection)
    const byJson = new Map<string, PrInterest>()
    for (const interests of interest.byScreen.values()) {
      for (const entry of interests) byJson.set(JSON.stringify(entry), entry)
    }
    const signature = JSON.stringify(Array.from(byJson.keys()).sort())
    if (interest.sent === signature) return
    interest.sent = signature
    if (interest.byScreen.size === 0) this.interests.delete(key)
    const reviewKeys = Array.from(byJson.values()).flatMap((entry) =>
      entry.kind === 'review' ? [detailKey({ hostId: interest.hostId, projectPath: interest.projectPath, number: entry.number })] : [])
    try {
      const checkout = repositoryOfScope(interest.projectPath) ? undefined : this.context(interest.projectPath)
      const repo = await this.repository(interest.hostId, interest.projectPath, connection)
      const known = await connection.api.prSetInterest(repo, Array.from(byJson.values()), checkout)
      this.repositories.set(key, known.repo)
      for (const detail of reviewKeys) if (this.checksHeard.get(detail)?.ok === false) this.checksHeard.delete(detail)
      this.applyChange(interest.hostId, known)
    } catch {
      interest.sent = undefined
      let changed = false
      for (const detail of reviewKeys) {
        if (this.checksHeard.get(detail)?.ok) continue
        this.checksHeard.set(detail, { ok: false })
        const state = this.details.get(detail)
        const next = state ? patchShown(state, checksMissing) : state
        if (state && next !== state) {
          this.details.set(detail, next!)
          changed = true
        }
      }
      if (changed) this.changes.notify()
    }
  }

  private listen(hostId: string, connection: HostConnection): void {
    if (this.listening.get(hostId)?.connection === connection) return
    this.listening.get(hostId)?.stop()
    const stopChanged = connection.events.subscribe('pr.changed', (change) => this.applyChange(hostId, change))
    const stopAccepted = connection.onAccepted(() => {
      for (const interest of this.interests.values()) {
        if (interest.hostId !== hostId) continue
        interest.sent = undefined
        this.send(interest)
      }
    })
    this.listening.set(hostId, { connection, stop: () => { stopChanged(); stopAccepted() } })
  }

  private applyChange(hostId: string, change: PrSyncChange): void {
    if (change.listChanged) this.listChanged(hostId, change.repo)
    if (change.pullRequests.length === 0 && change.checks.length === 0) return
    const pushed = new Map(change.pullRequests.map((pr) => [pr.number, pr]))
    const linkedProject = projectKey(hostId, change.repo)
    let changed = false
    if (this.interests.has(linkedProject)) {
      for (const pr of change.pullRequests) {
        const key = `${linkedProject}\u0000${pr.number}`
        const shown = this.linked.get(key)
        if (shown && !isNotOlder(pr, shown)) continue
        this.linked.set(key, pr)
        changed = true
      }
    }
    const checks = new Map(change.checks.map((entry) => [entry.number, entry.summary]))
    for (const [key, repo] of this.repositories) {
      if (!key.startsWith(`${hostId}\u0000`) || repo !== change.repo) continue
      for (const [number, summary] of checks) this.checksHeard.set(`${key}\u0000${number}`, { ok: true, value: summary })
    }
    for (const [key, state] of this.hosts) {
      if (!key.startsWith(`${hostId}\u0000`)) continue
      const filter = this.listFilters.get(key)
      const next = patchShown(state, (listing) => {
        let touched = false
        const projects = listing.projects.map((project) => {
          if (project.kind !== 'page' || this.repositories.get(projectKey(hostId, project.projectPath)) !== change.repo) return project
          touched = true
          const known = new Set(project.prs.map((pr) => pr.number))
          const added = !filter || filter.query.trim() ? [] : change.pullRequests.filter((pr) => !known.has(pr.number) && stateShows(filter.state, pr))
          const prs = [...added, ...project.prs].map((pr) => {
            const next = pushed.get(pr.number)
            const shown = next && isNotOlder(next, pr) ? next : pr
            const summary = checks.get(shown.number)
            return summary && summary.headSha === shown.headSha ? { ...shown, checksState: combinedChecksState(summary) } : shown
          })
          return { ...project, prs }
        })
        return touched ? retainListing({ ...listing, projects }, listing) : listing
      })
      if (next !== state) {
        this.hosts.set(key, next)
        changed = true
      }
    }
    for (const [key, state] of this.details) {
      if (!key.startsWith(`${hostId}\u0000`)) continue
      const next = patchShown(state, (detail) => {
        const shown = detail.overview.pullRequest
        if (pullRequestRepositoryKey(shown) !== change.repo) return detail
        const pr = pushed.get(shown.number)
        const summary = checks.get(shown.number)
        const isNewer = pr !== undefined && isNotOlder(pr, shown)
        if (!isNewer && !summary) return detail
        const next = { ...detail }
        if (isNewer) next.overview = { ...detail.overview, pullRequest: pr.reactions === undefined && shown.reactions ? { ...pr, reactions: shown.reactions } : pr }
        if (summary) {
          next.checks = summary
          next.missing = detail.missing.filter((part) => part !== 'checks')
          const reading = detail.reading?.filter((part) => part !== 'checks')
          if (reading?.length) next.reading = reading
          else delete next.reading
        }
        return retainDetail(next, detail)
      })
      if (next !== state) {
        this.details.set(key, next)
        changed = true
      }
    }
    if (changed) this.changes.notify()
  }

  private listChanged(hostId: string, repo: string): void {
    let isShownStale = false
    for (const [key, state] of this.hosts) {
      if (!key.startsWith(`${hostId}\u0000`)) continue
      const showsRepository = shownValue(state)?.projects.some((project) =>
        project.kind === 'page' && this.repositories.get(projectKey(hostId, project.projectPath)) === repo) ?? false
      if (!showsRepository) continue
      this.readAt.delete(key)
      if (key === listKey(hostId, this.filter)) isShownStale = true
    }
    if (isShownStale && this.listsShown > 0) void this.reloadRepository(hostId, repo)
  }

  private async reloadRepository(hostId: string, repo: string): Promise<void> {
    const filter = this.filter
    const key = listKey(hostId, filter)
    const shown = shownValue(this.hosts.get(key) ?? IDLE)
    if (!shown) return this.loadHost(hostId)
    await this.reads.read(this.hosts, key, hostId, `list:${filter.state}:${filter.query}`, async (connection, previous) => {
      const listing = previous ?? shown
      const paths = listing.projects
        .filter((project) => this.repositories.get(projectKey(hostId, project.projectPath)) === repo)
        .map((project) => project.projectPath)
      if (paths.length === 0) return listing
      const names = new Map(listing.projects.map((project) => [project.projectPath, project.folderName]))
      const listings = await connection.api.prListProjects(this.context(''), paths, hostFilter(filter))
      const read = new Map(listings.map((entry) => [entry.projectRoot, this.listedProject(entry, names)]))
      return { ...listing, projects: listing.projects.map((project) => read.get(project.projectPath) ?? project) }
    }, { retain: retainListing })
    if (this.hosts.get(key)?.kind === 'loaded') this.readAt.set(key, Date.now())
  }
}

function checksMissing(detail: PullRequestDetail): PullRequestDetail {
  if (!detail.reading?.includes('checks')) return detail
  const next: PullRequestDetail = { ...detail, missing: [...detail.missing, 'checks'] }
  const reading = detail.reading.filter((part) => part !== 'checks')
  if (reading.length) next.reading = reading
  else delete next.reading
  return next
}

function patchShown<T>(state: LoadState<T>, patch: (value: T) => T): LoadState<T> {
  if (state.kind === 'loaded') {
    const value = patch(state.value)
    return value === state.value ? state : { kind: 'loaded', value }
  }
  if (state.kind === 'idle' || state.previous === null) return state
  const previous = patch(state.previous)
  return previous === state.previous ? state : { ...state, previous }
}
