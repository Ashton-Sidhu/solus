import { hostKey } from '@solus/client-core/host-key'
import { codebaseRepositoryCheckouts, codebaseScopeKey } from '@solus/client-core/codebases'
import { serverConnections } from '@solus/client-core/server-connections'
import type { IpcContext } from '@solus/contracts/types'
import { codebasesStore, serversStore, type SurfaceContext } from '../../../contexts'
import { repositoryContext } from '../../../contexts/prs/linked-pr'
import type { PrProject } from '../../../contexts/prs/prs.store.svelte'
import { prProjectTargets, type PrProjectReach } from './pr-cross-project'
import { isSolusApiId } from '@solus/contracts/uplink'

export class PrPageScope {
  constructor(
    private readonly session: SurfaceContext,
    private readonly hostFilter: () => string | null = () => null,
    private readonly selectedCodebase: () => string | null = () => null,
  ) {}

  readonly codebaseId = $derived.by(() => this.session.projectPageScope.kind === 'all' ? this.selectedCodebase() : null)
  readonly aggregate = $derived.by(() => this.session.projectPageScope.kind === 'all')
  readonly allProjects = $derived.by(() => this.aggregate && !this.codebaseId)
  readonly pageKey = $derived.by(() => {
    if (this.codebaseId) return codebaseScopeKey(this.codebaseId)
    const scope = this.session.projectPageScope
    return scope.kind === 'project' ? scope.key : null
  })
  private readonly checkout = $derived.by(() => {
    const scope = this.session.projectPageScope
    return scope.kind === 'project' ? scope.checkout : null
  })
  readonly projectOptions = $derived.by(() =>
    this.session.projectScopeOptions.map((option) =>
      option.localOnly ? { ...option, available: false, unavailableNote: 'no git remote' } : option,
    ),
  )
  readonly scopeOptions = $derived.by(() => [
    ...this.projectOptions,
    ...codebasesStore.codebases.map((codebase) => ({
      key: codebaseScopeKey(codebase.id),
      projectKey: '',
      serverId: '',
      label: `${codebase.name} (codebase)`,
      available: true,
    })),
  ])
  readonly projectLabel = $derived.by(
    () => this.scopeOptions.find((option) => option.key === this.pageKey)?.label ?? null,
  )

  readonly projectPath = $derived.by(() => this.checkout?.projectRoot ?? null)
  readonly serverId = $derived.by(() => this.checkout?.serverId ?? null)
  readonly api = $derived.by(() => (this.serverId ? serverConnections.apiFor(this.serverId) : null))
  readonly scopeKey = $derived.by(
    () => (this.serverId && this.projectPath ? hostKey(this.serverId, this.projectPath) : ''),
  )

  ctx(): IpcContext {
    return this.projectPath ? this.session.ctxForDirectory(this.projectPath) : this.session.ctx
  }

  private readonly memberHosts = $derived.by(() => this.codebaseId ? codebasesStore.membersOf(this.codebaseId) : [])
  private readonly scopedMemberHosts = $derived.by(() =>
    this.memberHosts.filter(({ serverId }) => !this.hostFilter() || serverId === this.hostFilter()),
  )
  readonly membershipLoading = $derived.by(() =>
    this.scopedMemberHosts.some(({ presence, state, isStale }) =>
      presence === 'ready' && (state === 'idle' || (state === 'loading' && !isStale)),
    ),
  )
  readonly membershipRefreshing = $derived.by(() =>
    this.scopedMemberHosts.some(({ presence, state }) => presence === 'ready' && state === 'loading'),
  )
  readonly membershipFailures = $derived.by(() =>
    this.scopedMemberHosts.flatMap(({ serverId, label, presence, error }) =>
      presence === 'ready' && serverId && error
        ? [{ serverId, label: label ?? serverId, error: { kind: 'generic' as const, message: error } }]
        : [],
    ),
  )
  readonly codebaseUnavailable = $derived.by(() => !!this.codebaseId &&
    !this.scopedMemberHosts.some(({ presence }) => presence === 'ready'),
  )

  readonly projectTargets = $derived.by<(PrProject & { repositoryKey?: string })[]>(() => {
    const reach = {
      isOnlineCheckout: (serverId: string) =>
        !isSolusApiId(serverId) && serversStore.readinessFor(serverId).readiness === 'ready' &&
        (!this.hostFilter() || serverId === this.hostFilter()),
      apiFor: (serverId) => serverConnections.apiFor(serverId),
      ctxFor: (projectRoot: string) => this.session.ctxForDirectory(projectRoot),
    } satisfies PrProjectReach
    if (!this.codebaseId) return prProjectTargets(this.projectOptions.filter((option) => !option.localOnly), reach)
    const online = this.scopedMemberHosts.flatMap((host) =>
      host.serverId && reach.isOnlineCheckout(host.serverId) ? [{ ...host, serverId: host.serverId }] : [],
    )
    return codebaseRepositoryCheckouts(online).map(({ host, path, name, repositoryKey }) => ({
      serverId: host.serverId,
      projectRoot: path,
      label: name,
      repositoryKey,
      api: reach.apiFor(host.serverId),
      ctx: repositoryContext(this.session.ctx, path),
    }))
  })
  readonly reachableKey = $derived.by(() =>
    this.projectTargets.map((project) => `${project.serverId}\0${project.projectRoot}\0${project.repositoryKey ?? ''}`).join('\n'),
  )
}
