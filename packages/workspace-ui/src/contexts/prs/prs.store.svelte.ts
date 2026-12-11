





import type { HostApi } from '@solus/client-core/host-api'
import { hostKey } from '@solus/client-core/host-key'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serverConnections } from '@solus/client-core/server-connections'
import type { PrChecksSummary } from '@solus/contracts/checks-types'
import type { PrFilter, PrInterest, PrProjectCursor, PrSyncChange } from '@solus/contracts/providers'
import { projectScopeOf, worktreeProjectRoot, type IpcContext } from '@solus/contracts/types'
import { SvelteMap } from 'svelte/reactivity'
import { detached, ProjectPrs, projectPrsKey } from './project-prs.svelte'
import type { PullRequest } from './pull-request.svelte'
import { startupTranscript } from '../workspace/startup-transcript'
import { linkedPrIdentity, latestPrObservation, repositoryContext, type LinkedPr, type PrLink } from './linked-pr'
import { readPrListSnapshot, writePrListSnapshot } from '../../components/prs/lib/pr-list-memory'

export interface PrProject {
  serverId: string
  projectRoot: string
  label: string
  api: HostApi
  ctx: IpcContext
}

export interface PrListRead {
  force?: boolean
  changed?: readonly ProjectPrs[]
}

interface ProjectWants {
  project: ProjectPrs
  bySurface: Map<symbol, readonly PrInterest[]>
  sentInterests?: string
}

type PrChangeListener = (change: PrSyncChange, projects: ProjectPrs[]) => void

export class PrsStore {
  private readonly byProject = new SvelteMap<string, ProjectPrs>()
  private readonly wants = new Map<string, ProjectWants>()
  private readonly unsent = new Set<ProjectWants>()
  private sending: Promise<void> | undefined
  private readonly listeners = new Set<PrChangeListener>()
  private stopListening: (() => void) | undefined

  constructor(
    private readonly deferBackground: () => Promise<void> = () => startupTranscript.afterPaint(),
  ) {}

  want(api: HostApi, serverId: string, ctx: IpcContext, interests: readonly PrInterest[]): () => void {
    const project = this.get(api, serverId, ctx)
    let wants = this.wants.get(project.key)
    if (!wants) {
      wants = { project, bySurface: new Map() }
      this.wants.set(project.key, wants)
    }
    const surface = Symbol('pr-interest')
    wants.bySurface.set(surface, detached(interests))
    this.listen()
    this.send(wants)
    const held = wants
    return () => {
      if (!held.bySurface.delete(surface)) return
      this.send(held)
    }
  }

  onChange(listener: PrChangeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onListChanged(listener: (projects: ProjectPrs[]) => void): () => void {
    this.listen()
    return this.onChange((change, projects) => {
      if (change.listChanged && projects.length) listener(projects)
    })
  }

  private send(wants: ProjectWants): void {
    this.unsent.add(wants)
    this.sending ??= this.deferBackground().then(async () => {
      while (this.unsent.size) {
        const batch = [...this.unsent]
        this.unsent.clear()
        await Promise.all(batch.map((next) => this.sendNow(next)))
      }
    }).finally(() => { this.sending = undefined })
  }

  private async sendNow(wants: ProjectWants): Promise<void> {
    const { project, bySurface } = wants
    if (this.wants.get(project.key) !== wants) return
    const byJson = new Map<string, PrInterest>()
    for (const interests of bySurface.values()) {
      for (const interest of interests) byJson.set(JSON.stringify(interest), interest)
    }
    const signature = JSON.stringify([...byJson.keys()].sort())
    if (wants.sentInterests === signature) return
    wants.sentInterests = signature
    try {
      const checkout = project.checkoutContext
      const known = await project.hostApi.prSetInterest(await project.repository(), [...byJson.values()], checkout && detached(checkout))
      this.applyChange(project.serverId, known, project)
      if (!byJson.size && !bySurface.size && this.wants.get(project.key) === wants) this.wants.delete(project.key)
    } catch {
      wants.sentInterests = undefined
    }
  }

  private listen(): void {
    if (this.stopListening) return
    const changed = subscribeAllHosts('pr.changed', (serverId, change) => this.applyChange(serverId, change))
    const reconnected = serverConnections.onReadinessChange((serverId, status) => {
      if (status !== 'ready') return
      for (const wants of this.wants.values()) {
        if (wants.project.serverId === serverId) {
          wants.sentInterests = undefined
          this.send(wants)
        }
      }
    })
    this.stopListening = () => {
      changed()
      reconnected()
    }
  }

  projectsReading(serverId: string | null | undefined, repositoryKey: string): ProjectPrs[] {
    return [...this.byProject.values()].filter((project) =>
      project.serverId === serverId && project.repositoryKey === repositoryKey)
  }

  private applyChange(serverId: string, change: PrSyncChange, origin?: ProjectPrs): void {
    if (origin) origin.repositoryKey ??= change.repo
    const projects = this.projectsReading(serverId, change.repo)
    for (const project of projects) {
      for (const pullRequest of change.pullRequests) project.absorbSynced(pullRequest)
      for (const { number, summary } of change.checks) project.get(number).absorbChecks(summary)
    }
    for (const listener of this.listeners) listener(change, projects)
  }

  get(api: HostApi, serverId: string, ctx: IpcContext): ProjectPrs {
    const key = projectPrsKey(serverId, ctx)
    const existing = this.byProject.get(key)
    if (existing) {
      existing.reachThrough(api, ctx)
      return existing
    }
    const created = new ProjectPrs(api, serverId, ctx, worktreeProjectRoot(projectScopeOf(ctx.session)))
    this.byProject.set(key, created)
    return created
  }

  at(serverId: string | null | undefined, projectScope: string | null | undefined): ProjectPrs | null {
    if (!serverId || !projectScope) return null
    return this.byProject.get(hostKey(serverId, worktreeProjectRoot(projectScope))) ?? null
  }

  linkedPr(serverId: string | null | undefined, link: PrLink, fallbackScope: string | null): LinkedPr | null {
    const identity = linkedPrIdentity(link, fallbackScope)
    if (!identity) return null
    const live = this.livePr(serverId, identity.targetScope, identity.number)
    const pullRequest = latestPrObservation(live, 'snapshot' in link ? link.snapshot : undefined)
    return {
      ...identity,
      title: pullRequest?.title || identity.title,
      url: identity.url ?? pullRequest?.url ?? null,
      pullRequest,
      missing: link.missing === true && !live,
    }
  }

  livePr(serverId: string | null | undefined, repository: string, number: number): PullRequest | null {
    return this.at(serverId, repository)?.prFor(number)
      ?? this.projectsReading(serverId, repository)
        .map((project) => project.prFor(number))
        .find((pullRequest) => pullRequest !== null)
      ?? null
  }

  checksIn(serverId: string, repositoryKey: string, number: number): PrChecksSummary | undefined {
    return this.projectsReading(serverId, repositoryKey)
      .map((project) => project.prs.get(number)?.checks)
      .find((summary) => summary !== undefined)
  }

  wantLinkedPrs(api: HostApi, serverId: string, ctx: IpcContext, links: readonly PrLink[]): () => void {
    const byScope = new Map<string, PrInterest[]>()
    for (const link of links) {
      const identity = linkedPrIdentity(link, projectScopeOf(ctx.session))
      if (!identity) continue
      const interests = byScope.get(identity.targetScope) ?? []
      interests.push({ kind: 'pull-request', number: identity.number })
      byScope.set(identity.targetScope, interests)
    }
    const releases = [...byScope].map(([scope, interests]) => this.want(api, serverId, repositoryContext(ctx, scope), interests))
    return () => { for (const release of releases) release() }
  }

  get all(): ProjectPrs[] {
    return [...this.byProject.values()]
  }

  async listProjects(targets: PrProject[], filter: PrFilter, read: PrListRead = {}): Promise<void> {
    const named = new Set(targets.map((target) => projectPrsKey(target.serverId, target.ctx)))
    for (const key of this.byProject.keys()) {
      if (!named.has(key) && !this.wants.has(key)) this.byProject.delete(key)
    }
    const byHost = new Map<string, ProjectPrs[]>()
    for (const target of targets) {
      const project = this.get(target.api, target.serverId, target.ctx)
      if (!this.needsListing(project, filter, read)) continue
      const projects = byHost.get(target.serverId) ?? []
      projects.push(project)
      byHost.set(target.serverId, projects)
    }
    await Promise.all([...byHost.values()].map((projects) => this.listHost(projects, detached(filter), !!read.force)))
  }

  private needsListing(project: ProjectPrs, filter: PrFilter, read: PrListRead): boolean {
    if (read.force) return true
    if (read.changed) return read.changed.includes(project)
    if (project.error?.kind === 'unavailable') return false
    return !project.holdsFreshListing(filter)
  }

  private async listHost(projects: ProjectPrs[], filter: PrFilter, force: boolean): Promise<void> {
    const reads = projects.map((project) => ({ project, token: project.beginListing(filter) }))
    try {
      if (force) await Promise.all(projects.map((project) => project.forgetListing(filter)))
      const [first] = projects
      const listings = await first.hostApi.prListProjects(
        detached(first.hostContext),
        projects.map((project) => project.projectScope),
        filter,
      )
      const byRoot = new Map(listings.map((listing) => [listing.projectRoot, listing]))
      for (const { project, token } of reads) {
        const listing = byRoot.get(project.projectScope)
        if (listing) project.acceptListing(token, filter, listing)
      }
    } catch (error) {
      for (const { project, token } of reads) project.failListing(token, error)
    } finally {
      for (const { project, token } of reads) project.endListing(token)
    }
  }

  async loadMore(projects: ProjectPrs[]): Promise<void> {
    const byHost = new Map<string, Array<{ project: ProjectPrs; from: PrProjectCursor }>>()
    for (const project of projects) {
      const from = project.beginMore()
      if (!from) continue
      const reads = byHost.get(project.serverId) ?? []
      reads.push({ project, from })
      byHost.set(project.serverId, reads)
    }
    await Promise.all([...byHost.values()].map(async (reads) => {
      const [{ project: first }] = reads
      const filter = detached(first.filter)
      try {
        const listings = await first.hostApi.prListProjects(
          detached(first.hostContext),
          reads.map(({ project }) => project.projectScope),
          filter,
          reads.map(({ from }) => from),
        )
        const byRoot = new Map(listings.map((listing) => [listing.projectRoot, listing]))
        for (const { project, from } of reads) {
          const listing = byRoot.get(project.projectScope)
          if (listing) project.acceptMore(from, filter, listing)
        }
      } catch (error) {
        for (const { project } of reads) project.failMore(error)
      } finally {
        for (const { project } of reads) project.endMore()
      }
    }))
  }

  async readPage(
    scopes: ProjectPrs[],
    filter: PrFilter,
    opts: PrListRead & { memoryKey: string; targets?: PrProject[] },
  ): Promise<void> {
    if (scopes.length === 0) return
    const state = filter.state ?? 'open'
    if (!filter.query) {
      const remembered = readPrListSnapshot(opts.memoryKey, state)
      for (const scope of scopes) {
        const entry = remembered?.projects.find(
          (project) => project.serverId === scope.serverId && project.projectRoot === scope.projectScope,
        )
        if (entry) scope.showCached(entry.items)
      }
    }
    if (opts.targets) await this.listProjects(opts.targets, filter, opts)
    else if (this.needsListing(scopes[0], filter, opts)) await this.listHost([scopes[0]], detached(filter), !!opts.force)
    const answered = scopes.filter((scope) => scope.loaded && !scope.error && !scope.filter.query)
    if (filter.query || answered.length === 0) return
    writePrListSnapshot(opts.memoryKey, {
      state,
      savedAt: Date.now(),
      projects: answered.map((scope) => ({
        serverId: scope.serverId,
        projectRoot: scope.projectScope,
        items: scope.items,
      })),
    })
  }
}

export { ProjectPrs, projectPrsKey, detached, type PrQuery } from './project-prs.svelte'
