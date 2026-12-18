import { sameItems } from '@solus/client-core/keep-equal'
import { KeyedListeners, Listeners } from '../../lib/listeners'
import type { HostConnections } from '../hosts/host-connections'
import type { HostRegistry } from '../hosts/host-registry'
import type { Projects } from '../projects/projects'
import type { SessionShells } from '../threads/session-shell'
import type { SolusFolderShell, SolusThreadShell, ThreadDirectory } from '../threads/thread-directory'
import type { ThreadListState } from '../threads/thread-list-state'
import type { ThreadListV2Facts } from '../threads/threadListV2'
import { createSessionRowBuilder, type SessionPlacement, type SessionRow, type SessionRowContext } from './session-row'
import { emptySteadyRows, stepSteadyRows, type SteadyRowsInput, type SteadyRowsState } from './steady-rows'
import { SessionGroups } from './session-groups'
import { WorkingReturns } from './working-returns'

export interface SessionListSources {
  readonly threads: Pick<ThreadDirectory, 'changes' | 'threads' | 'changedPositions' | 'folders' | 'openingAutomation' | 'openingProject' | 'stateOf' | 'remembered'>
  readonly threadList: Pick<ThreadListState, 'changes' | 'facts' | 'changedKeys'>
  readonly projects: Pick<Projects, 'changes' | 'projectOf' | 'isDeleted'>
  readonly connections: Pick<HostConnections, 'changes' | 'state' | 'readiness'>
  readonly shells: Pick<SessionShells, 'changes' | 'follows' | 'progressOf'>
  readonly registry: Pick<HostRegistry, 'changes' | 'hosts'>
  readonly scope: () => string
}

type HostPlacements = readonly SessionPlacement[]

const HOME_ONLY: ReadonlySet<string> = new Set(['~'])
const NO_PLACEMENTS: HostPlacements = []

export class SessionList {
  readonly changes = new Listeners()
  readonly placementChanges = new Listeners()
  readonly rowChanges = new KeyedListeners()
  readonly sessionGroups = new SessionGroups()
  readonly workingReturns = new WorkingReturns()
  private readonly builder = createSessionRowBuilder()
  private shells: readonly SolusThreadShell[] = []
  private facts: ThreadListV2Facts
  private folders: readonly SolusFolderShell[] | undefined
  private folderPaths = new Map<string, Set<string>>()
  private awayHosts: ReadonlySet<string> = new Set()
  private current: SessionRow[] = []
  private byKey = new Map<string, SessionRow>()
  private found = new Map<string, SessionRow>()
  private foundShown: readonly SessionPlacement[] = NO_PLACEMENTS
  private shownRows: readonly SessionRow[] | undefined
  private hasNewPlacements = false
  private groups = new Map<string, HostPlacements>()
  private steady: SteadyRowsState<HostPlacements> = emptySteadyRows()
  private steadyInputs = new Map<string, SteadyRowsInput<HostPlacements>>()
  private steadyScope: string | undefined
  private shown: HostPlacements = NO_PLACEMENTS
  private holding = false
  private releaseTimer: ReturnType<typeof setTimeout> | undefined
  private readonly rowActions = new Map<string, number>()

  constructor(private readonly sources: SessionListSources) {
    this.facts = sources.threadList.facts()
    sources.threads.changes.subscribe(() => this.refresh(sources.threads.threads() === this.shells))
    sources.threadList.changes.subscribe(() => this.refresh(false))
    sources.projects.changes.subscribe(() => this.refresh(true))
    sources.connections.changes.subscribe(() => this.followHosts())
    sources.registry.changes.subscribe(() => this.followHosts())
    sources.shells.changes.subscribe(() => this.step())
    this.followHosts()
    this.refresh(true)
  }

  row = (key: string): SessionRow | undefined => this.byKey.get(key) ?? this.found.get(key)

  rows = (): readonly SessionRow[] => (this.shownRows ??= this.current.slice())

  placements = (): readonly SessionPlacement[] => this.shown

  foundPlacements = (): readonly SessionPlacement[] => this.foundShown

  isHolding = (): boolean => this.holding

  noteRowAction(hostId: string): void {
    this.rowActions.set(hostId, (this.rowActions.get(hostId) ?? 0) + 1)
    this.step()
  }

  private followHosts(): void {
    const away = new Set(this.sources.registry.hosts().filter(host => this.sources.connections.readiness(host.id).away).map(host => host.id))
    if (away.size === this.awayHosts.size && [...away].every(hostId => this.awayHosts.has(hostId))) {
      this.step()
      return
    }
    this.awayHosts = away
    this.refresh(true)
  }

  private context(facts: ThreadListV2Facts): SessionRowContext {
    const { threads, projects } = this.sources
    const folders = threads.folders()
    if (folders !== this.folders) {
      this.folders = folders
      this.folderPaths = new Map()
      for (const { hostId, folder } of folders) {
        const paths = this.folderPaths.get(hostId)
        if (paths) paths.add(folder.path)
        else this.folderPaths.set(hostId, new Set([folder.path]))
      }
    }
    return {
      facts,
      awayHosts: this.awayHosts,
      folderPathsOf: hostId => this.folderPaths.get(hostId) ?? HOME_ONLY,
      automationName: (hostId, automationId) => threads.openingAutomation(hostId, automationId),
      projectOf: (hostId, projectId) => projects.projectOf(projectId) ?? (projects.isDeleted(projectId) ? undefined : threads.openingProject(hostId, projectId)),
    }
  }

  private refresh(isWhole: boolean): void {
    const { threads, threadList } = this.sources
    const shells = threads.threads()
    const facts = threadList.facts()
    const keys = isWhole || threads.folders() !== this.folders ? undefined : threadList.changedKeys(this.facts)
    const positions = keys && shells.length === this.current.length ? threads.changedPositions(this.shells, keys) : undefined
    this.shells = shells
    this.facts = facts
    const context = this.context(facts)
    const changed: string[] = []
    let hierarchyChanged = false
    let childRenamed = false
    const place = (index: number, row: SessionRow) => {
      const prior = this.current[index]
      if (prior === row) return
      this.current[index] = row
      if (prior?.record.parentSessionId !== row.record.parentSessionId || prior?.placement.archivedAt !== row.placement.archivedAt) hierarchyChanged = true
      if (row.record.parentSessionId && prior?.title !== row.title) childRenamed = true
      if (prior?.placement !== row.placement) this.hasNewPlacements = true
      if (this.byKey.get(row.key) === row) return
      this.byKey.set(row.key, row)
      changed.push(row.key)
    }
    if (positions) {
      for (const index of positions) place(index, this.builder.build(shells[index]!, context))
    } else {
      const previous = this.byKey
      const hasSameKeys = shells.length === this.current.length && shells.every((shell, index) => this.current[index]!.key === shell.key)
      if (!hasSameKeys) {
        hierarchyChanged = true
        this.current = new Array<SessionRow>(shells.length)
        this.byKey = new Map()
        this.hasNewPlacements = true
      }
      shells.forEach((shell, index) => {
        const row = this.builder.build(shell, context)
        if (!hasSameKeys && previous.get(row.key) === row) {
          this.current[index] = row
          this.byKey.set(row.key, row)
        } else place(index, row)
      })
      if (!hasSameKeys) {
        for (const key of previous.keys()) if (!this.byKey.has(key)) changed.push(key)
        this.builder.retain({ has: key => this.byKey.has(key) || this.found.has(key) })
        this.shownRows = undefined
      }
    }
    if (changed.length) this.shownRows = undefined
    this.updateGroups(changed, hierarchyChanged)
    const hasNewFound = this.refreshFound(context, changed)
    const priorShown = this.shown
    this.step()
    if (priorShown === this.shown && (hasNewFound || childRenamed || hierarchyChanged)) this.placementChanges.notify()
    for (const key of changed) this.rowChanges.notify(key)
    if (changed.length) this.changes.notify()
  }

  private updateGroups(changed: readonly string[], hierarchyChanged: boolean): void {
    const reset = this.sources.scope() !== this.steadyScope
    if (hierarchyChanged || reset) this.sessionGroups.refresh(this.current, this.byKey, reset)
    else if (changed.length) this.sessionGroups.update(changed, this.byKey)
  }

  private refreshFound(context: SessionRowContext, changed: string[]): boolean {
    const remembered = this.sources.threads.remembered()
    if (!remembered.length && !this.found.size) return false
    const found = new Map<string, SessionRow>()
    for (const shell of remembered) {
      if (this.byKey.has(shell.key)) continue
      const row = this.builder.build(shell, context)
      found.set(shell.key, row)
      if (this.found.get(shell.key) !== row) changed.push(shell.key)
    }
    for (const key of this.found.keys()) if (!found.has(key) && !this.byKey.has(key)) changed.push(key)
    this.found = found
    const placements = [...found.values()].map(row => row.placement)
    if (sameItems(placements, this.foundShown)) return false
    this.foundShown = placements
    return true
  }

  private step(): void {
    const { connections, registry, shells, threads } = this.sources
    const scope = this.sources.scope()
    if (scope !== this.steadyScope) {
      this.steady = emptySteadyRows()
      this.steadyInputs = new Map()
      this.rowActions.clear()
      this.steadyScope = scope
    }
    const hadNewPlacements = this.hasNewPlacements
    if (hadNewPlacements) {
      this.hasNewPlacements = false
      const groups = new Map<string, SessionPlacement[]>()
      for (const { placement } of this.current) {
        const group = groups.get(placement.hostId)
        if (group) group.push(placement)
        else groups.set(placement.hostId, [placement])
      }
      const kept = new Map<string, HostPlacements>()
      for (const [hostId, group] of groups) {
        const held = this.groups.get(hostId)
        kept.set(hostId, held && sameItems(group, held) ? held : group)
      }
      this.groups = kept
    }
    const inputs = new Map<string, SteadyRowsInput<HostPlacements>>()
    const add = (hostId: string, isConnecting: boolean) => {
      const source = this.groups.get(hostId) ?? NO_PLACEMENTS
      const prior = this.steadyInputs.get(hostId)
      const rowActions = this.rowActions.get(hostId) ?? 0
      if (shells.follows(hostId)) {
        const progress = shells.progressOf(hostId)
        inputs.set(hostId, {
          hostId,
          rows: source.length || progress.status === 'live' ? source : null,
          sequence: progress.sequence,
          status: progress.status,
          generation: progress.generation,
          isConnecting,
          rowActions,
        })
        return
      }
      const isLoaded = threads.stateOf(hostId).kind === 'loaded'
      const rows = source.length || isLoaded ? source : null
      const generation = (prior?.generation ?? 0) + Number(isLoaded && (prior?.status !== 'live' || prior.rows !== rows))
      inputs.set(hostId, {
        hostId,
        rows,
        sequence: generation,
        status: isLoaded ? 'live' : isConnecting ? 'synchronizing' : 'cached',
        generation,
        isConnecting,
        rowActions,
      })
    }
    for (const host of registry.hosts()) {
      const readiness = connections.state(host.id)?.readiness
      add(host.id, readiness === 'ready' || readiness === 'checking' || readiness === 'reconnecting')
    }
    for (const hostId of this.groups.keys()) if (!inputs.has(hostId)) add(hostId, false)
    this.steadyInputs = inputs
    const now = Date.now()
    const steady = stepSteadyRows(this.steady, [...inputs.values()], now)
    const hasNewSteady = steady !== this.steady
    this.steady = steady
    clearTimeout(this.releaseTimer)
    this.releaseTimer = steady.releaseAt === null ? undefined : setTimeout(() => this.step(), Math.max(0, steady.releaseAt - now))
    if (!hadNewPlacements && !hasNewSteady) return
    let held: Map<string, Map<string, SessionPlacement>> | undefined
    for (const [hostId, host] of steady.hosts) {
      if (host.shown === inputs.get(hostId)?.rows) continue
      held ??= new Map()
      held.set(hostId, new Map(host.shown?.map(placement => [placement.key, placement])))
    }
    const shown: SessionPlacement[] = []
    for (const { placement } of this.current) {
      const hostHeld = held?.get(placement.hostId)
      const kept = hostHeld ? hostHeld.get(placement.key) : placement
      if (kept) shown.push(kept)
    }
    const isHolding = held !== undefined
    if (isHolding === this.holding && sameItems(shown, this.shown)) return
    this.holding = isHolding
    this.shown = shown
    this.placementChanges.notify()
  }
}
