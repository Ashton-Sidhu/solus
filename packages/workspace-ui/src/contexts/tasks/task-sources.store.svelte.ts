



import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serverConnections } from '@solus/client-core/server-connections'
import { issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'
import type { IssueSourceOptions, IssueSourceState } from '@solus/contracts/task-types'
import type { PersonalSettings } from '@solus/contracts/settings'
import { hosts } from '../hosts/hosts.svelte'

const SOURCES_CHANGED_DEBOUNCE_MS = 100

export interface IssueSourceSettings {
  readonly values: Pick<PersonalSettings, 'issueSources'>
  onChange(listener: (change: { set: object; reset: readonly string[] }) => void): () => void
}

export function taskHostId(): string | null {
  const isReady = (serverId: string) =>
    serverConnections.serverIds().includes(serverId)
    && serverConnections.readinessFor(serverId).readiness === 'ready'
    && hosts.hasExecution(serverId)
  const device = serverConnections.localServerId()
  if (device && isReady(device)) return device
  const primary = serverConnections.defaultServerId()
  return primary && isReady(primary) ? primary : null
}

export class IssueSourcesStore {
  sources = $state<IssueSourceState[]>([])
  error = $state<string | null>(null)
  options = $state<IssueSourceOptions | null>(null)
  optionsError = $state<string | null>(null)
  host = $state<string | null | undefined>(undefined)

  #settings: IssueSourceSettings | null = null
  #optionLoad: Promise<IssueSourceOptions | null> | null = null
  #readGeneration = 0
  #changeTimer: ReturnType<typeof setTimeout> | null = null
  #pendingReads = $state(0)
  #isStarted = false

  start(): void {
    if (this.#isStarted) return
    this.#isStarted = true
    subscribeAllHosts('issues.sourcesChanged', (serverId) => {
      if (serverId !== taskHostId()) return
      if (this.#changeTimer) clearTimeout(this.#changeTimer)
      this.#changeTimer = setTimeout(() => {
        this.#changeTimer = null
        void this.load()
      }, SOURCES_CHANGED_DEBOUNCE_MS)
    })
    serverConnections.onReadinessChange((_serverId, readiness) => {
      if (readiness === 'ready') void this.load()
    })
  }

  useSources(settings: IssueSourceSettings): () => void {
    this.#settings = settings
    const stop = settings.onChange((change) => {
      if ('issueSources' in change.set || change.reset.includes('issueSources')) void this.load()
    })
    return () => {
      stop()
      if (this.#settings === settings) this.#settings = null
    }
  }


  get configured(): IssueSource[] {
    return $state.snapshot(this.#settings?.values.issueSources ?? []) as IssueSource[]
  }

  get refreshing(): boolean {
    return this.#pendingReads > 0 || this.sources.some((source) => source.refreshing)
  }

  readonly sourceByKey: Map<string, IssueSourceState> = $derived(
    new Map(this.sources.map((source) => [source.sourceKey, source])),
  )


  async load(opts: { refresh?: 'force' } = {}): Promise<void> {
    const generation = ++this.#readGeneration
    const serverId = taskHostId()
    const configured = this.configured
    if (!serverId || configured.length === 0) {
      this.sources = []
      this.error = null
      this.host = serverId
      return
    }
    this.#pendingReads++
    try {
      const answer = await serverConnections.apiFor(serverId).issuesList({
        sources: configured,
        issueIds: [],
        ...(opts.refresh && { refresh: opts.refresh }),
      })
      if (this.#readGeneration !== generation) return
      this.sources = answer.sources ?? []
      this.error = null
      this.host = serverId
    } catch (error) {
      if (this.#readGeneration !== generation) return
      this.error = error instanceof Error ? error.message : String(error)
      this.host = serverId
    } finally {
      this.#pendingReads--
    }
  }

  async loadMore(source: IssueSource): Promise<void> {
    const serverId = taskHostId()
    if (!serverId) throw new Error('No connected task host.')
    const generation = ++this.#readGeneration
    const answer = await serverConnections.apiFor(serverId).issuesList({
      sources: this.configured, loadMore: issueSourceKey(source), issueIds: [],
    })
    if (this.#readGeneration !== generation) return
    this.sources = answer.sources ?? []
    this.error = null
    this.host = serverId
  }




  loadOptions(): Promise<IssueSourceOptions | null> {
    if (this.#optionLoad) return this.#optionLoad
    const load = (async () => {
      try {
        const serverId = taskHostId()
        if (!serverId) throw new Error('No connected machine runs agents, so no machine can read GitHub or Jira.')
        const options = await serverConnections.apiFor(serverId).issuesSourceOptions()
        this.options = options
        this.optionsError = null
        return options
      } catch (error) {
        this.optionsError = error instanceof Error ? error.message : String(error)
        return null
      } finally {
        this.#optionLoad = null
      }
    })()
    this.#optionLoad = load
    return load
  }
}

export const issueSourcesStore = new IssueSourcesStore()
