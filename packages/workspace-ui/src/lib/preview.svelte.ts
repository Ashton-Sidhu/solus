import { serverConnections } from '@solus/client-core/server-connections'
import { MemoryCache } from '@solus/contracts/cache'
import type { IpcContext, SessionMeta } from '@solus/contracts/types'
import type { SessionMessageWindow, SessionPreviewResult } from '@solus/contracts/session-history'
import type { PickerEntry } from './sessionUtils'
import {
  extractPreviewMessages,
  type LoadedHitWindow,
  type PreviewExtraction,
} from './sessionPreviewMessages'
import type { HostApi } from '@solus/client-core/host-api'
import { stampSessionMeta } from '@solus/client-core/session-meta'

export interface PreviewHost {
  serverId: string
  loadSessionPreview: HostApi['loadSessionPreview']
  loadSessionMessageWindow: HostApi['loadSessionMessageWindow']
  getSessionInfo: HostApi['getSessionInfo']
}

interface PreviewLoaderDeps {
  hostFor(serverId: string): PreviewHost
}

export interface PreviewHitTarget {
  target?: import('@solus/contracts/session-search').SessionSearchTarget
  serverId: string
  sessionId: string
  messageId: number
}

interface TranscriptEnds {
  snapshot: PreviewExtraction
  totalMessages: number
}

const HIT_WINDOW_RADIUS = 1

export class PreviewLoader {
  snapshot = $state<PreviewExtraction | null>(null)
  hitWindow = $state<LoadedHitWindow | null>(null)
  messageCount = $state<number | undefined>(undefined)
  loading = $state(false)

  #cache = new MemoryCache<string, SessionPreviewResult>({ maxEntries: 100 })
  #hitCache = new MemoryCache<string, SessionMessageWindow>({ maxEntries: 100 })
  #seq = 0
  #debounce: ReturnType<typeof setTimeout> | null = null
  #frame: number | null = null

  constructor(private readonly deps: PreviewLoaderDeps) {}

  clearCache() {
    this.#cache.clear()
    this.#hitCache.clear()
  }

  reset() {
    this.#cancelPending()
    this.#seq++
    this.#blank()
    this.loading = false
  }

  #cancelPending() {
    if (this.#debounce) {
      clearTimeout(this.#debounce)
      this.#debounce = null
    }
    if (this.#frame) {
      cancelAnimationFrame(this.#frame)
      this.#frame = null
    }
  }

  #blank() {
    this.snapshot = null
    this.hitWindow = null
    this.messageCount = undefined
  }

  #applyEnds(ends: TranscriptEnds) {
    this.snapshot = ends.snapshot
    this.messageCount = ends.totalMessages
  }

  #apply(result: SessionPreviewResult) {
    this.#applyEnds(endsOf(result))
    this.hitWindow = null
  }

  #historyCacheKey(entry: Extract<PickerEntry, { kind: 'history' }>, serverId: string): string {
    return `${serverId}:${entry.meta.provider}:${entry.meta.projectPath}:${entry.meta.sessionId}`
  }

  #cachedEnds(entry: PickerEntry): TranscriptEnds | null {
    if (entry.kind === 'open') {
      return {
        snapshot: extractPreviewMessages(entry.session.messages),
        totalMessages: entry.session.messages.length,
      }
    }
    const serverId = entry.meta.serverId
    if (!serverId) return null
    const cached = this.#cache.get(this.#historyCacheKey(entry, serverId))
    return cached ? endsOf(cached) : null
  }

  async #loadEnds(entry: PickerEntry, ctx: IpcContext): Promise<TranscriptEnds | null> {
    const cached = this.#cachedEnds(entry)
    if (cached) return cached
    if (entry.kind !== 'history' || !entry.meta.serverId) return null
    const host = this.deps.hostFor(entry.meta.serverId)
    const result = await host.loadSessionPreview(
      entry.meta.sessionId,
      entry.meta.projectPath,
      ctx,
      entry.meta.provider,
    )
    this.#cache.set(this.#historyCacheKey(entry, entry.meta.serverId), result)
    return endsOf(result)
  }

  showHit(
    hit: PreviewHitTarget,
    source: PickerEntry | null,
    ctx: IpcContext,
    shouldApply: () => boolean,
  ) {
    this.#cancelPending()

    const windowKey = JSON.stringify([hit.serverId, hit.sessionId, hit.target ?? hit.messageId])
    const cachedWindow = this.#hitCache.get(windowKey)
    const cachedEnds = source ? this.#cachedEnds(source) : null
    if (cachedWindow && (cachedEnds || !source)) {
      this.#seq++
      this.loading = false
      this.#applyHit(cachedWindow, hit, cachedEnds)
      return
    }

    const seq = ++this.#seq
    this.loading = true
    this.#blank()
    this.#debounce = setTimeout(async () => {
      try {
        const host = this.deps.hostFor(hit.serverId)
        const [window, ends] = await Promise.all([
          cachedWindow
            ?? host.loadSessionMessageWindow({
              sessionId: hit.sessionId,
              messageId: hit.messageId,
              radius: HIT_WINDOW_RADIUS,
              target: hit.target,
            }).then((loaded) => {
              this.#hitCache.set(windowKey, loaded)
              return loaded
            }),
          source ? this.#loadEnds(source, ctx).catch(() => null) : Promise.resolve(null),
        ])
        if (seq === this.#seq && shouldApply()) {
          this.loading = false
          this.#applyHit(window, hit, ends)
        }
      } catch {
        if (seq === this.#seq) this.loading = false
      }
    }, 140)
  }

  #applyHit(window: SessionMessageWindow, hit: PreviewHitTarget, ends: TranscriptEnds | null) {
    if (ends) this.#applyEnds(ends)
    else {
      this.snapshot = null
      this.messageCount = window.messages.length + window.hiddenBefore + window.hiddenAfter
    }
    this.hitWindow = window.messages.length ? { window, hitMessageId: window.hitMessageId ?? hit.messageId } : null
  }

  show(
    entry: PickerEntry,
    ctx: IpcContext,
    shouldApply: () => boolean,
    onMeta?: (meta: SessionMeta) => void,
  ) {
    this.#cancelPending()

    if (entry.kind === 'open') {
      const seq = ++this.#seq
      this.loading = false
      this.#frame = requestAnimationFrame(() => {
        if (seq !== this.#seq) return
        this.#frame = null
        this.#applyEnds(this.#cachedEnds(entry)!)
        this.hitWindow = null
      })
      return
    }

    const metaServerId = entry.meta.serverId
    if (!metaServerId) {
      this.#seq++
      this.loading = false
      this.#blank()
      return
    }

    const cached = this.#cache.get(this.#historyCacheKey(entry, metaServerId))
    if (cached) {
      this.#seq++
      this.loading = false
      this.#apply(cached)
      return
    }

    const seq = ++this.#seq
    this.loading = true
    this.#blank()
    this.#debounce = setTimeout(async () => {
      try {
        const host = this.deps.hostFor(metaServerId)
        const [result, info] = await Promise.all([
          host.loadSessionPreview(
            entry.meta.sessionId,
            entry.meta.projectPath,
            ctx,
            entry.meta.provider,
          ),
          host.getSessionInfo(entry.meta.sessionId).catch(() => null),
        ])
        this.#cache.set(this.#historyCacheKey(entry, metaServerId), result)
        if (seq === this.#seq && shouldApply()) {
          this.#apply(result)
          this.loading = false
          if (info) onMeta?.(stampSessionMeta(info, host.serverId)!)
        }
      } catch {
        if (seq === this.#seq) this.loading = false
      }
    }, 140)
  }
}

function endsOf(result: SessionPreviewResult): TranscriptEnds {
  return {
    snapshot: extractPreviewMessages([...result.head, ...result.tail]),
    totalMessages: result.totalMessages,
  }
}

export function createSessionPreviewStore(): PreviewLoader {
  return new PreviewLoader({
    hostFor: (serverId) => {
      const resolvedServerId = serverConnections.resolveId(serverId)
      const api = serverConnections.apiFor(resolvedServerId)
      return {
        serverId: resolvedServerId,
        loadSessionPreview: api.loadSessionPreview,
        loadSessionMessageWindow: api.loadSessionMessageWindow,
        getSessionInfo: api.getSessionInfo,
      }
    },
  })
}
