import { requestPrListStat } from '@solus/client-core/pr-list-stats'
import { combinedChecksState, type PrChecksSummary } from '@solus/contracts/checks-types'
import type { ChangedFileStat } from '@solus/contracts/git-types'
import type { PrConversationItem, PrFilter, PrInterest, PrListPage, PrPendingWorkflowRuns, PrProjectListing, PrRef, PrStack, PrSyncChange, PrUnavailableReason, PrViewedFiles, PullRequest, PullRequestOverview, RepoRef, ReviewThread } from '@solus/contracts/providers'
import { isRepositoryKey } from '@solus/contracts/repository-key'
import type { NotificationPr } from '@solus/contracts/notifications'
import type { IpcContext, FolderEntry } from '@solus/contracts/types'
import { HostQuery, shownValue, type HostRead } from '../../lib/host-query'
import { Listeners } from '../../lib/listeners'
import { settle } from '../../lib/settle'
import { projectContext } from '../conversation/lib/ipc-context'
import type { HostConnection } from '../hosts/host-connections'
import { isGithubAuthError } from './lib/pr-presentation'
import { pullRequestRepositoryKey } from './lib/pull-request-list'
import { retainDetail, retainListing } from './lib/pull-request-retain'
import { memoryOfflineCacheDatabase, OfflineCache } from '@solus/client-core/offline-cache'


export type ProjectPullRequests =
  | { kind: 'page'; projectPath: string; folderName: string; prs: PullRequest[]; hasMore: boolean; page: number; cursor: string | null }
  | { kind: 'unavailable'; projectPath: string; folderName: string; reason: PrUnavailableReason }
  | { kind: 'error'; projectPath: string; folderName: string; message: string }

export interface HostPullRequests {
  projects: ProjectPullRequests[]
  viewerLogin: string | null
}

export type PullRequestFolder = Pick<FolderEntry, 'path' | 'folderName'> & { repositoryKey: string }

export interface PullRequestListFilter {
  folders?: readonly PullRequestFolder[]
  state: NonNullable<PrFilter['state']> | 'merged'
  query: string
}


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

export type MissingDetailPart = 'comments' | 'threads' | 'files' | 'checks' | 'stack' | 'workflowRuns'
export type DetailPart = MissingDetailPart | 'overview'

export interface PullRequestRef {
  hostId: string
  projectPath: string
  number: number
}

export interface PullRequestTarget {
  projectPath: string
  number: number
}

export type Settled<T> = { ok: true; value: T } | { ok: false }

const UNREACHABLE = 'This host cannot be reached now.'

export function connectedHost(connection: HostConnection | null): HostConnection {
  if (!connection || connection.state.readiness !== 'ready') throw new Error('Connect to this host to make this change.')
  return connection
}

export function detailKey(ref: PullRequestRef): string {
  return `${ref.hostId}\u0000${ref.projectPath}\u0000${ref.number}`
}

function targetOf(ref: PullRequestRef): PullRequestTarget {
  return { projectPath: ref.projectPath, number: ref.number }
}

export function notificationRepositoryKey(pr: Pick<NotificationPr, 'host' | 'owner' | 'repo'>): string {
  return `${pr.host}/${pr.owner}/${pr.repo}`.toLowerCase()
}

export function projectsWithPullRequests(projects: readonly FolderEntry[]): PullRequestFolder[] {
  return projects.filter((project): project is FolderEntry & PullRequestFolder => project.repositoryKey !== null)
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
    stack: part('stack', 'stack', answers.stack, shown?.stack, null),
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

export interface PullRequestDirectoryDeps {
  connectionFor: (hostId: string) => HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope: () => string
  organizationId: () => string | null
  cache?: OfflineCache
  resumed?: Pick<Listeners, 'subscribe'>
}

export class PullRequestDirectory {
  readonly changes = new Listeners()
  readonly lists: HostQuery<PullRequestListFilter, HostPullRequests>
  readonly linkChoices: HostQuery<{ projectPath: string; query: string }, PrListPage>
  readonly details: HostQuery<PullRequestTarget, PullRequestDetail>
  readonly viewed: HostQuery<PullRequestTarget, PrViewedFiles>
  private readonly repositories = new Map<string, string>()
  private readonly repoRefs = new Map<string, Promise<RepoRef>>()
  private readonly interests = new Map<string, ProjectInterest>()
  private readonly checksHeard = new Map<string, Settled<PrChecksSummary>>()
  private readonly linked = new Map<string, PullRequest>()
  private readonly unsent = new Set<ProjectInterest>()
  private sending = false
  private readonly listening = new Map<string, { connection: HostConnection; stop: () => void }>()

  constructor(private readonly deps: PullRequestDirectoryDeps) {
    const store = deps.cache ?? new OfflineCache(memoryOfflineCacheDatabase())
    const shared = { connectionFor: deps.connectionFor, connectionChanges: deps.connectionChanges, scope: deps.scope, resumed: deps.resumed }
    this.lists = new HostQuery({
      ...shared,
      read: (connection, filter, context) => this.readList(connection, filter, context),
      retain: retainListing,
      cache: {
        store,
        key: (filter) => filter.folders
          ? JSON.stringify(['list', filter.state, filter.query, filter.folders])
          : `list:${filter.state}:${filter.query}`,
      },
    })
    this.linkChoices = new HostQuery({
      ...shared,
      read: (connection, { projectPath, query }) =>
        connection.api.prList(this.context(projectPath), query ? { state: 'all', query } : { state: 'open' }),
    })
    this.details = new HostQuery({
      ...shared,
      read: (connection, target, context) => this.readDetail(connection, target, context),
      retain: retainDetail,
      staleTimeMs: 60_000,
      cache: { store, key: (target) => `detail:${target.projectPath}:${target.number}` },
    })
    this.viewed = new HostQuery({
      ...shared,
      read: async (connection, target) => connection.api.prViewedFiles(await this.prRef({ hostId: connection.hostId, ...target }, connection)),
      staleTimeMs: 0,
      cache: { store, key: (target) => `viewed-files:${target.projectPath}:${target.number}` },
    })
  }

  listKey(hostId: string, filter: PullRequestListFilter): string {
    return this.lists.key(hostId, filter)
  }

  detailKey(ref: PullRequestRef): string {
    return this.details.key(ref.hostId, targetOf(ref))
  }

  viewedKey(ref: PullRequestRef): string {
    return this.viewed.key(ref.hostId, targetOf(ref))
  }

  loadMore(key: string, projectPath: string): Promise<void> {
    return this.lists.readWith(key, async (connection, filter, { previous }) => {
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
    })
  }

  async locate(pr: NotificationPr, hostIds: readonly string[]): Promise<PullRequestRef | null> {
    const key = notificationRepositoryKey(pr)
    for (const hostId of hostIds) {
      const connection = this.deps.connectionFor(hostId)
      if (!connection || connection.state.readiness !== 'ready') continue
      const projects = await connection.api.listFolders().catch(() => [])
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

  forgetHost(hostId: string): void {
    this.lists.forgetHost(hostId)
    this.linkChoices.forgetHost(hostId)
    this.details.forgetHost(hostId)
    this.viewed.forgetHost(hostId)
    for (const map of [this.linked, this.checksHeard, this.repoRefs, this.repositories]) {
      for (const key of Array.from(map.keys())) if (key.startsWith(`${hostId}\u0000`)) map.delete(key)
    }
    for (const [key, interest] of Array.from(this.interests)) if (interest.hostId === hostId) this.interests.delete(key)
    this.listening.get(hostId)?.stop()
    this.listening.delete(hostId)
    this.changes.notify()
  }

  forgetScope(): void {
    this.lists.forgetScope()
    this.linkChoices.forgetScope()
    this.details.forgetScope()
    this.viewed.forgetScope()
    this.linked.clear()
    this.checksHeard.clear()
    this.repoRefs.clear()
    this.repositories.clear()
    for (const interest of this.interests.values()) interest.sent = undefined
    this.changes.notify()
  }

  context(projectPath: string): IpcContext {
    return projectContext(projectPath, this.deps.organizationId())
  }

  repository = (hostId: string, projectPath: string, connection = this.deps.connectionFor(hostId)): Promise<RepoRef> => {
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

  async prRef(ref: PullRequestRef, connection = this.deps.connectionFor(ref.hostId)): Promise<PrRef> {
    return { repo: await this.repository(ref.hostId, ref.projectPath, connection), number: ref.number }
  }

  async loadListStat(hostId: string, pr: PullRequest) {
    const connection = this.deps.connectionFor(hostId)
    if (!connection || connection.state.readiness !== 'ready' || !pr.listSummary) return
    const generation = connection.state.sessionGeneration
    const scope = this.deps.scope()
    const row = await requestPrListStat(connection.api, pr.baseRepo, pr)
    if (connection === this.deps.connectionFor(hostId) && connection.state.sessionGeneration === generation && scope === this.deps.scope()) return row
  }

  private readList: HostRead<PullRequestListFilter, HostPullRequests> = async (connection, filter, { previous, show }) => {
    const hostId = connection.hostId
    this.listen(hostId, connection)
    const listFor = (paths: string[]) => connection.api.prListProjects(this.context(paths[0]!), paths, hostFilter(filter))
    const viewerFor = (path: string) => connection.api.providerViewer(this.context(path)).then((answer) => answer.login, () => null)
    const knownPaths = filter.folders ? [] : previous?.projects.map((project) => project.projectPath) ?? []
    const early = knownPaths.length > 0 ? settle(() => listFor(knownPaths)) : null
    const projects = filter.folders ?? projectsWithPullRequests(await connection.api.listFolders())
    if (projects.length === 0) return { projects: [], viewerLogin: null }
    for (const project of projects) this.repositories.set(projectKey(hostId, project.path), project.repositoryKey)
    const paths = projects.map((project) => project.path)
    const sameProjects = paths.length === knownPaths.length && paths.every((path) => knownPaths.includes(path))
    const reused = early && sameProjects ? await early : null
    const listings = reused?.ok ? reused.value : await listFor(paths)
    const rows = listedProjects(listings, projects)
    const viewer = rows.find((row) => row.kind === 'page' && row.prs[0]?.viewer)
    if (viewer?.kind === 'page' && viewer.prs[0]?.viewer) return { projects: rows, viewerLogin: viewer.prs[0].viewer }
    show({ projects: rows, viewerLogin: previous?.viewerLogin ?? null })
    return { projects: rows, viewerLogin: await viewerFor(paths[0]!) }
  }

  private readDetail: HostRead<PullRequestTarget, PullRequestDetail> = async (connection, target, { previous, show }) => {
    const ref: PullRequestRef = { hostId: connection.hostId, ...target }
    const key = detailKey(ref)
    const listed = previous ? null : this.listedPullRequest(ref)
    const answers: DetailAnswers = {}
    const queryKey = this.detailKey(ref)
    const compose = () => composeDetail({ ...answers, checks: this.checksHeard.get(key) }, shownValue(this.details.stateOf(queryKey)), listed)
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
    const part = <V>(read: Promise<V>, file: (value: Settled<V>) => void) => settle(() => read).then((value) => {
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
  }

  private listedPullRequest(ref: PullRequestRef): PullRequest | null {
    for (const { value } of this.lists.shownOf(ref.hostId)) {
      const project = value.projects.find((entry) => entry.projectPath === ref.projectPath)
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
    const connection = this.deps.connectionFor(interest.hostId)
    if (!connection) return
    this.listen(interest.hostId, connection)
    const byJson = new Map<string, PrInterest>()
    for (const interests of interest.byScreen.values()) {
      for (const entry of interests) byJson.set(JSON.stringify(entry), entry)
    }
    const signature = JSON.stringify(Array.from(byJson.keys()).sort())
    if (interest.sent === signature) return
    interest.sent = signature
    const scope = this.deps.scope()
    const generation = connection.state.sessionGeneration
    const current = () => interest.sent === signature && this.deps.scope() === scope
      && connection.state.sessionGeneration === generation && this.deps.connectionFor(interest.hostId) === connection
    if (interest.byScreen.size === 0) this.interests.delete(key)
    const reviewRefs = Array.from(byJson.values()).flatMap((entry): PullRequestRef[] =>
      entry.kind === 'review' ? [{ hostId: interest.hostId, projectPath: interest.projectPath, number: entry.number }] : [])
    try {
      const checkout = repositoryOfScope(interest.projectPath) ? undefined : this.context(interest.projectPath)
      const repo = await this.repository(interest.hostId, interest.projectPath, connection)
      if (!current()) return
      const known = await connection.api.prSetInterest(repo, Array.from(byJson.values()), checkout)
      if (!current()) return
      this.repositories.set(key, known.repo)
      for (const ref of reviewRefs) if (this.checksHeard.get(detailKey(ref))?.ok === false) this.checksHeard.delete(detailKey(ref))
      this.applyChange(interest.hostId, known)
    } catch {
      if (!current()) return
      interest.sent = undefined
      for (const ref of reviewRefs) {
        if (this.checksHeard.get(detailKey(ref))?.ok) continue
        this.checksHeard.set(detailKey(ref), { ok: false })
        this.details.patch(this.detailKey(ref), checksMissing)
      }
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

  private showsRepository(hostId: string, listing: HostPullRequests, repo: string): boolean {
    return listing.projects.some((project) => project.kind === 'page' && this.repositories.get(projectKey(hostId, project.projectPath)) === repo)
  }

  private updateLinked(hostId: string, change: PrSyncChange): void {
    const project = projectKey(hostId, change.repo)
    if (!this.interests.has(project)) return
    let changed = false
    for (const pr of change.pullRequests) {
      const key = `${project}\u0000${pr.number}`
      const shown = this.linked.get(key)
      if (shown && !isNotOlder(pr, shown)) continue
      this.linked.set(key, pr)
      changed = true
    }
    for (const { number, summary } of change.checks) {
      const key = `${project}\u0000${number}`
      const shown = this.linked.get(key)
      if (!shown || summary.headSha !== shown.headSha) continue
      const checksState = combinedChecksState(summary)
      if (shown.checksState === checksState) continue
      this.linked.set(key, { ...shown, checksState })
      changed = true
    }
    if (changed) this.changes.notify()
  }

  private applyChange(hostId: string, change: PrSyncChange): void {
    if (change.listChanged) {
      const stale = new Set(this.lists.shownOf(hostId).filter(({ value }) => this.showsRepository(hostId, value, change.repo)).map(({ input }) => JSON.stringify(input)))
      if (stale.size > 0) this.lists.invalidate(hostId, (filter) => stale.has(JSON.stringify(filter)))
    }
    if (change.pullRequests.length === 0 && change.checks.length === 0) return
    const pushed = new Map(change.pullRequests.map((pr) => [pr.number, pr]))
    this.updateLinked(hostId, change)
    const checks = new Map(change.checks.map((entry) => [entry.number, entry.summary]))
    for (const [key, repo] of this.repositories) {
      if (!key.startsWith(`${hostId}\u0000`) || repo !== change.repo) continue
      for (const [number, summary] of checks) this.checksHeard.set(`${key}\u0000${number}`, { ok: true, value: summary })
    }
    this.lists.patchHost(hostId, (listing, filter) => {
      if (!this.showsRepository(hostId, listing, change.repo)) return listing
      const projects = listing.projects.map((project) => {
        if (project.kind !== 'page' || this.repositories.get(projectKey(hostId, project.projectPath)) !== change.repo) return project
        const known = new Set(project.prs.map((pr) => pr.number))
        const added = filter.query.trim() ? [] : change.pullRequests.filter((pr) => !known.has(pr.number) && stateShows(filter.state, pr))
        const prs = [...added, ...project.prs].map((pr) => {
          const next = pushed.get(pr.number)
          const shown = next && isNotOlder(next, pr) ? next : pr
          const summary = checks.get(shown.number)
          return summary && summary.headSha === shown.headSha ? { ...shown, checksState: combinedChecksState(summary) } : shown
        })
        return { ...project, prs }
      })
      return retainListing({ ...listing, projects }, listing)
    })
    this.details.patchHost(hostId, (detail) => {
      const shown = detail.overview.pullRequest
      if (pullRequestRepositoryKey(shown) !== change.repo) return detail
      const pr = pushed.get(shown.number)
      const summary = checks.get(shown.number)
      const isNewer = pr !== undefined && !pr.listSummary && isNotOlder(pr, shown)
      if (!isNewer && !summary) return detail
      const next = { ...detail }
      if (isNewer) {
        const sameHead = shown.headSha === pr.headSha && shown.baseRef === pr.baseRef
        next.overview = {
          ...detail.overview,
          pullRequest: {
            ...pr,
            reactions: pr.reactions ?? shown.reactions,
            ...(sameHead && pr.viewer === shown.viewer && pr.viewerApproval === undefined && { viewerApproval: shown.viewerApproval }),
            ...(sameHead && pr.mergeQueue === undefined && { mergeQueue: shown.mergeQueue }),
            ...(sameHead && pr.mergeStateStatus === null && { mergeStateStatus: shown.mergeStateStatus }),
          },
        }
      }
      if (summary) {
        next.checks = summary
        next.missing = detail.missing.filter((part) => part !== 'checks')
        const reading = detail.reading?.filter((part) => part !== 'checks')
        if (reading?.length) next.reading = reading
        else delete next.reading
      }
      return retainDetail(next, detail)
    })
  }
}

function listedProjects(listings: PrProjectListing[], projects: readonly PullRequestFolder[]): ProjectPullRequests[] {
  const names = new Map(projects.map((project) => [project.path, project.folderName]))
  const rows = listings.map((listing) => listedProject(listing, names))
  const errors = rows.filter((project) => project.kind === 'error')
  if (errors.length > 0 && errors.length === rows.length && errors.every((project) => isGithubAuthError(project.message))) {
    throw new Error(errors[0]!.message)
  }
  return rows
}

function listedProject(listing: PrProjectListing, names: Map<string, string>): ProjectPullRequests {
  const projectPath = listing.projectRoot
  const folderName = names.get(projectPath) ?? projectPath
  if ('page' in listing) {
    const { items, hasMore, page, cursor } = listing.page
    return { kind: 'page', projectPath, folderName, prs: items, hasMore, page, cursor: cursor ?? null }
  }
  if ('unavailable' in listing) return { kind: 'unavailable', projectPath, folderName, reason: listing.unavailable }
  return { kind: 'error', projectPath, folderName, message: listing.error }
}

function checksMissing(detail: PullRequestDetail): PullRequestDetail {
  if (!detail.reading?.includes('checks')) return detail
  const next: PullRequestDetail = { ...detail, missing: [...detail.missing, 'checks'] }
  const reading = detail.reading.filter((part) => part !== 'checks')
  if (reading.length) next.reading = reading
  else delete next.reading
  return next
}
