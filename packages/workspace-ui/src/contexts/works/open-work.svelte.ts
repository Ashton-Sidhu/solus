import type { Work } from '@solus/contracts/types'
import type { HostEventMap, HostEventName } from '@solus/contracts/host-events'
import type { HostApi } from '@solus/client-core/host-api'
import type { HostReadiness, LinkReadiness } from '@solus/client-core/host-readiness'
import { rpcErrorCode } from '@solus/client-core/rpc-error'
import { WorkspaceRequestError } from '@solus/contracts/solus-api/client'

export type OpenWorkStatus = 'loading' | 'ready' | 'error' | 'unavailable'
export type UnavailableReason = 'deleted' | 'no-access'

export interface OpenWorkHost {
  readonly serverId: string
  readonly api: Pick<HostApi, 'loadWork'>
  subscribe<K extends HostEventName>(type: K, listener: (payload: HostEventMap[K]) => void): () => void
  onReadinessChange(listener: (readiness: LinkReadiness) => void): () => void
  readiness(): HostReadiness
}

export interface OpenWorkRecords {
  saved(workId: string, serverId: string): Work | undefined
  accept(work: Work, serverId: string): void
}

export type SavedListener = (work: Work, serverId: string) => void

export class OpenWork {
  status = $state<OpenWorkStatus>('loading')
  unavailableReason = $state<UnavailableReason | null>(null)
  error = $state<string | null>(null)
  reconnecting = $state(false)
  refreshing = $state(false)
  refs = 0

  private host: OpenWorkHost | null = null
  private stops: (() => void)[] = []
  private generation = 0
  private reading: Promise<void> | null = null
  private readAgain = false
  private readonly listeners = new Set<SavedListener>()

  constructor(readonly workId: string, private readonly records: OpenWorkRecords) {}

  get serverId(): string | null {
    return this.host?.serverId ?? null
  }

  bind(host: OpenWorkHost): void {
    this.stop()
    this.host = host
    this.status = this.records.saved(this.workId, host.serverId) ? 'ready' : 'loading'
    this.unavailableReason = null
    this.error = null
    this.reconnecting = host.readiness() !== 'ready' && host.readiness() !== 'checking'
    this.stops.push(
      host.subscribe('works.changed', (change) => {
        if (change.workId !== this.workId) return
        if (change.deleted) this.markUnavailable('deleted')
        else if (this.isNewer(host.serverId, change)) void this.refresh()
      }),
      host.subscribe('share.changed', (change) => {
        if (change.resource.kind === 'work' && change.resource.id === this.workId) void this.refresh()
      }),
      host.onReadinessChange((next) => {
        if (next !== 'ready') {
          this.reconnecting = true
          return
        }
        if (!this.reconnecting) return
        this.reconnecting = false
        void this.refresh()
      }),
    )
    void this.refresh()
  }

  stop(): void {
    this.generation++
    for (const stop of this.stops.splice(0)) stop()
    this.reading = null
    this.readAgain = false
    this.refreshing = false
  }

  refresh(): Promise<void> {
    if (!this.host || this.status === 'unavailable') return Promise.resolve()
    if (this.reading) {
      this.readAgain = true
      return this.reading
    }
    const generation = this.generation
    const reading = this.readUntilCurrent(this.host, generation).finally(() => {
      if (generation === this.generation) {
        this.reading = null
        this.refreshing = false
      }
    })
    this.reading = reading
    return reading
  }

  retry(): void {
    if (this.host && this.status === 'unavailable') this.bind(this.host)
    else void this.refresh()
  }

  onSaved(listener: SavedListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  notify(work: Work, serverId: string): void {
    for (const listener of this.listeners) listener(work, serverId)
  }

  markUnavailable(reason: UnavailableReason): void {
    this.stop()
    this.status = 'unavailable'
    this.unavailableReason = reason
  }

  private isNewer(serverId: string, change: HostEventMap['works.changed']): boolean {
    const saved = this.records.saved(this.workId, serverId)
    if (!saved) return true
    return change.contentVersion > saved.contentVersion || Date.parse(change.version) > Date.parse(saved.updatedAt)
  }

  private async readUntilCurrent(host: OpenWorkHost, generation: number): Promise<void> {
    this.refreshing = true
    do {
      this.readAgain = false
      await this.readOnce(host, generation)
    } while (this.readAgain && generation === this.generation)
  }

  private async readOnce(host: OpenWorkHost, generation: number): Promise<void> {
    try {
      const work = await host.api.loadWork(this.workId)
      if (generation !== this.generation) return
      if (!work) {
        this.markUnavailable('deleted')
        return
      }
      this.records.accept(work, host.serverId)
      this.status = 'ready'
      this.error = null
    } catch (error) {
      if (generation !== this.generation) return
      const reason = unavailableReasonOf(error)
      if (reason) {
        this.markUnavailable(reason)
        return
      }
      this.error = error instanceof Error ? error.message : String(error)
      if (!this.records.saved(this.workId, host.serverId)) this.status = 'error'
    }
  }
}

export function unavailableReasonOf(error: Parameters<typeof String>[0]): UnavailableReason | null {
  if (error instanceof WorkspaceRequestError) return error.status === 404 ? 'deleted' : error.status === 403 ? 'no-access' : null
  return error instanceof Error && rpcErrorCode(error) === 'FORBIDDEN' ? 'no-access' : null
}

export function isStaleWrite(error: Parameters<typeof String>[0]): boolean {
  return error instanceof WorkspaceRequestError && error.status === 412
}
