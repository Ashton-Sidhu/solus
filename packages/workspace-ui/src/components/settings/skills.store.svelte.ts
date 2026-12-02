import { SvelteMap } from 'svelte/reactivity'
import type { HostApi } from '@solus/client-core/host-api'
import type { HostEventSubscriber } from '@solus/client-core/host-event-subscriber'
import { parseSkillSource, type InstalledSkill, type SkillProgressEvent, type SkillScope, type SourceSkillsFailure, type SourceSkillsResult } from '@solus/contracts/skill-types'
import type { RemoteSkill } from '@solus/contracts/types'

/** Where a skills call hears its own progress: the events of the host it calls. */
export type SkillProgressEvents = Pick<HostEventSubscriber, 'subscribe'>

/** A new name for one call, so its client reads only its own `skills.progressed` events. */
function newOperationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** Follows one call's progress until the returned stop runs. */
function followProgress(events: SkillProgressEvents | undefined, operationId: string, onProgress: (event: SkillProgressEvent) => void): () => void {
  if (!events) return () => {}
  return events.subscribe('skills.progressed', (event: SkillProgressEvent) => {
    if (event.operationId === operationId) onProgress(event)
  })
}

/** One inventory per host, shared by mounted Settings pages. */
export class SkillsStore {
  skills = $state<InstalledSkill[]>([])
  /** Whose skills these are: the host's, or the caller's own in their seats there. */
  scope = $state<SkillScope>('host')
  loading = $state(false)
  loaded = $state(false)
  error = $state('')
  busy = $state<string | null>(null)
  /** The stage of the install in `busy`, as the host reports it; null before its first report or on an older host. */
  installProgress = $state<SkillProgressEvent | null>(null)
  readonly errors = new SvelteMap<string, string>()
  private readonly installedIds = new SvelteMap<string, string>()
  private loadSequence = 0

  async load(api: Pick<HostApi, 'skillsList'>): Promise<void> {
    const sequence = ++this.loadSequence
    this.loading = true
    this.error = ''
    try {
      const result = await api.skillsList()
      if (sequence !== this.loadSequence) return
      if (result.ok) {
        this.installedIds.clear()
        this.skills = result.skills
        this.scope = result.scope ?? 'host'
        this.loaded = true
      } else this.error = result.error
    } catch {
      if (sequence === this.loadSequence) this.error = 'Could not load global skills. Try again.'
    } finally {
      if (sequence === this.loadSequence) this.loading = false
    }
  }

  matching(filter: string): InstalledSkill[] {
    const query = filter.trim().toLowerCase()
    return this.skills.filter((skill) => `${skill.name} ${skill.agents.join(' ')} ${skill.source ?? ''}`.toLowerCase().includes(query))
  }

  isInstalled(skill: RemoteSkill): boolean {
    return this.installedIds.has(skill.id) || this.skills.some((installed) => installed.name === skill.name && installed.source === skill.repo)
  }

  /** `githubToken` reaches the host for this install only, for a skill in a private repository. */
  async install(api: Pick<HostApi, 'skillsInstall' | 'skillsList'>, skill: RemoteSkill, canManage: boolean, events?: SkillProgressEvents, githubToken?: string): Promise<boolean> {
    if (this.busy) return false
    this.busy = skill.id
    this.installProgress = null
    this.errors.delete(skill.id)
    const operationId = newOperationId()
    const stopFollowing = followProgress(events, operationId, (event) => { this.installProgress = event })
    try {
      const result = await api.skillsInstall(skill.id, operationId, githubToken)
      if (!result.ok) {
        this.errors.set(skill.id, result.error || 'Could not install the skill.')
        return false
      }
      this.installedIds.set(skill.id, skill.name)
      if (canManage) await this.load(api)
      return true
    } catch {
      this.errors.set(skill.id, 'Could not install the skill. Try again.')
      return false
    } finally {
      stopFollowing()
      this.busy = null
      this.installProgress = null
    }
  }

  async remove(api: Pick<HostApi, 'skillsRemove' | 'skillsList'>, name: string): Promise<boolean> {
    if (this.busy) return false
    this.busy = name
    this.errors.delete(name)
    try {
      const result = await api.skillsRemove(name)
      if (!result.ok) {
        this.errors.set(name, result.error)
        await this.load(api)
        return false
      }
      for (const [id, installedName] of this.installedIds) {
        if (installedName === name) this.installedIds.delete(id)
      }
      await this.load(api)
      return true
    } catch {
      this.errors.set(name, 'Could not remove the skill. Try again.')
      return false
    } finally {
      this.busy = null
    }
  }
}

// Stable host lookup cache; only the state inside each store is reactive.
const stores = new Map<string, SkillsStore>()
export function skillsForHost(serverId: string): SkillsStore {
  let store = stores.get(serverId)
  if (!store) {
    store = new SkillsStore()
    stores.set(serverId, store)
  }
  return store
}

/** A settings card scrolls with the page, so a long list is paged rather than
 *  virtualized: mount one page, grow by one page on request. Build a fresh
 *  window whenever the underlying list changes so paging restarts at the top. */
export class ListWindow {
  static readonly PAGE = 25
  shown = $state(ListWindow.PAGE)

  slice<T>(items: T[]): T[] {
    return items.length > this.shown ? items.slice(0, this.shown) : items
  }

  remaining(total: number): number {
    return Math.max(0, total - this.shown)
  }

  showMore(): void {
    this.shown += ListWindow.PAGE
  }
}

/** How one search reads: whether the host reads sources, where its progress arrives, and a token for a private GitHub repository. */
export interface SkillSearchOptions {
  canReadSources: boolean
  events?: SkillProgressEvents
  githubToken?: string
}

/**
 * Search state is local to one page; invalidate as soon as the query changes.
 * A query that names a source (a GitHub repository, a website, or a pasted
 * `npx skills add …`) lists that source's skills instead of searching skills.sh.
 */
export class SkillSearch {
  results = $state<RemoteSkill[]>([])
  searching = $state(false)
  hasSearched = $state(false)
  error = $state('')
  /** Why the last source read failed, so the client can offer a token for `no-access`. */
  failure = $state<SourceSkillsFailure | null>(null)
  /** The source the results come from (`owner/repo` or a host), or null for a skills.sh search. */
  source = $state<string | null>(null)
  /** The host's progress while it reads the source: a clone's percentage, then the read. */
  progress = $state<SkillProgressEvent | null>(null)
  private sequence = 0

  cancel(): void {
    this.sequence++
    this.results = []
    this.hasSearched = false
    this.error = ''
    this.failure = null
    this.searching = false
    this.source = null
    this.progress = null
  }

  /** True when the query names a source rather than search terms. */
  static namesSource(query: string): boolean {
    return parseSkillSource(query) !== null || /^https?:\/\//i.test(query.trim())
  }

  async search(
    api: Pick<HostApi, 'skillsSearch' | 'skillsFromSource'>,
    query: string,
    options: SkillSearchOptions = { canReadSources: false },
  ): Promise<void> {
    const sequence = ++this.sequence
    this.error = ''
    this.failure = null
    this.results = []
    this.hasSearched = false
    this.source = null
    this.progress = null
    if (!query.trim()) return
    if (SkillSearch.namesSource(query)) return this.readSource(api, query, options, sequence)
    this.searching = true
    try {
      const results = await api.skillsSearch(query.trim())
      if (sequence !== this.sequence) return
      this.results = results
      this.hasSearched = true
    } catch {
      if (sequence === this.sequence) this.error = 'Could not search skills.sh. Try again.'
    } finally {
      if (sequence === this.sequence) this.searching = false
    }
  }

  private async readSource(
    api: Pick<HostApi, 'skillsFromSource'>,
    query: string,
    options: SkillSearchOptions,
    sequence: number,
  ): Promise<void> {
    const parsed = parseSkillSource(query)
    if (!parsed) {
      this.error = 'Use a GitHub repository (owner/repo or github.com/owner/repo, not a branch or folder) or an https:// website that publishes skills.'
      return
    }
    if (!options.canReadSources) {
      this.error = 'Update Solus on this host to add skills from GitHub or a website.'
      return
    }
    this.source = parsed.kind === 'github' ? `${parsed.owner}/${parsed.repo}` : parsed.host
    this.searching = true
    const operationId = newOperationId()
    const stopFollowing = followProgress(options.events, operationId, (event) => {
      if (sequence === this.sequence) this.progress = event
    })
    try {
      const result: SourceSkillsResult = await api.skillsFromSource(query.trim(), operationId, options.githubToken || undefined)
      if (sequence !== this.sequence) return
      if (result.ok) {
        this.source = result.source
        this.results = result.skills
        this.hasSearched = true
      } else {
        this.error = result.error
        this.failure = result.reason ?? 'unreachable'
      }
    } catch {
      if (sequence === this.sequence) this.error = `Could not read skills from ${this.source}. Try again.`
    } finally {
      stopFollowing()
      if (sequence === this.sequence) {
        this.searching = false
        this.progress = null
      }
    }
  }
}
