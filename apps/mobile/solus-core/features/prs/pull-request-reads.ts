import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'
import { isGithubAuthError } from './lib/pr-presentation'
import type { OfflineCache } from '@solus/client-core/offline-cache'


export type LoadState<T> =
  | { kind: 'idle' }
  | { kind: 'loading'; previous: T | null }
  | { kind: 'loaded'; value: T }
  | { kind: 'error'; message: string; githubAuth: boolean; offline: boolean; previous: T | null }

export const IDLE = { kind: 'idle' } as const

export function shownValue<T>(state: LoadState<T>): T | null {
  return state.kind === 'loaded' ? state.value : state.kind === 'idle' ? null : state.previous
}

export const UNREACHABLE = 'This host cannot be reached now.'

export function connectedHost(connection: HostConnection | null): HostConnection {
  if (!connection || connection.state.readiness !== 'ready') throw new Error('Connect to this host to make this change.')
  return connection
}

export interface ReadSharing {
  share?: boolean
  force?: boolean
}

export interface ReadOptions<T> extends ReadSharing {
  retain?: (next: T, shown: T) => T
}

interface SharedRead {
  request: number
  connection: HostConnection
  generation: number
  done: Promise<void>
}

export class HostReads {
  private readonly requests = new Map<string, number>()
  private readonly shared = new Map<string, SharedRead>()
  private nextRequest = 0

  constructor(
    private readonly changes: Listeners,
    private readonly connectionFor: (hostId: string) => HostConnection | null,
    private readonly cache: OfflineCache,
  ) {}

  read<T>(
    map: Map<string, LoadState<T>>,
    key: string,
    hostId: string,
    cacheKey: string,
    run: (connection: HostConnection, previous: T | null, show: (partial: T) => void) => Promise<T>,
    options: ReadOptions<T> = {},
  ): Promise<void> {
    const onWire = this.shared.get(key)
    if (options.share && !options.force && onWire && this.isCurrent(key, hostId, onWire)) return onWire.done
    const done = this.start(map, key, hostId, cacheKey, run, options.retain)
    const connection = this.connectionFor(hostId)
    const request = this.requests.get(key)
    if (options.share && connection && request !== undefined) {
      const entry = { request, connection, generation: connection.state.sessionGeneration, done }
      this.shared.set(key, entry)
      void done.finally(() => { if (this.shared.get(key) === entry) this.shared.delete(key) })
    }
    return done
  }

  private isCurrent(key: string, hostId: string, read: SharedRead): boolean {
    return this.requests.get(key) === read.request
      && this.connectionFor(hostId) === read.connection
      && read.connection.state.sessionGeneration === read.generation
  }

  private async start<T>(
    map: Map<string, LoadState<T>>,
    key: string,
    hostId: string,
    cacheKey: string,
    run: (connection: HostConnection, previous: T | null, show: (partial: T) => void) => Promise<T>,
    retain: ((next: T, shown: T) => T) | undefined,
  ): Promise<void> {
    const request = ++this.nextRequest
    this.requests.set(key, request)
    let previous = shownValue(map.get(key) ?? IDLE)
    const connection = this.connectionFor(hostId)
    if (!connection) {
      previous ??= await this.cache.read<T>(hostId, cacheKey)
      if (this.requests.get(key) !== request) return
      map.set(key, { kind: 'error', message: UNREACHABLE, githubAuth: false, offline: true, previous })
      this.changes.notify()
      return
    }
    const generation = connection.state.sessionGeneration
    const isCurrent = () => this.requests.get(key) === request
      && this.connectionFor(hostId) === connection
      && connection.state.sessionGeneration === generation
    let running = true
    const kept = (answer: T): T => {
      const shown = shownValue(map.get(key) ?? IDLE)
      return retain && shown !== null ? retain(answer, shown) : answer
    }
    const show = (partial: T) => {
      if (!running || !isCurrent()) return
      const next = kept(partial)
      const state = map.get(key)
      if (state?.kind === 'loading' && state.previous === next) return
      previous = next
      map.set(key, { kind: 'loading', previous: next })
      this.changes.notify()
    }
    map.set(key, { kind: 'loading', previous })
    this.changes.notify()
    if (previous === null) {
      void this.cache.read<T>(hostId, cacheKey).then((copy) => {
        if (copy !== null && previous === null) show(copy)
      })
    }
    let next: LoadState<T>
    try {
      next = { kind: 'loaded', value: kept(await run(connection, previous, show)) }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      next = { kind: 'error', message, githubAuth: isGithubAuthError(message), offline: connection.state.readiness !== 'ready', previous }
    }
    running = false
    if (!isCurrent()) return
    map.set(key, next)
    this.changes.notify()
    if (next.kind === 'loaded') void this.cache.write(hostId, cacheKey, next.value)
  }

  forgetHost<T>(map: Map<string, LoadState<T>>, hostId: string): void {
    for (const key of Array.from(map.keys())) {
      if (!key.startsWith(`${hostId}\u0000`)) continue
      map.delete(key)
      this.requests.delete(key)
      this.shared.delete(key)
    }
  }
}

export type Settled<T> = { ok: true; value: T } | { ok: false }

export async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await promise }
  } catch {
    return { ok: false }
  }
}
