import type { HostApi } from '@solus/client-core/host-api'
import { faviconCandidatePaths } from '@solus/client-core/project-favicon-paths'
import { isChat } from '@solus/contracts/chat'
import { isAbsoluteHostPath, joinHostPath } from '@solus/contracts/host-path'
import { KeyedListeners, type Listeners } from '../listeners'
import { getProjectFaviconResourceKey, isProjectFaviconFallbackUrl, PROJECT_FAVICON_FALLBACK_MARKER } from '../shared/projectFavicon'
import type { ProjectFaviconCache, ProjectFaviconTarget } from './projectFaviconCache'

interface FaviconHost {
  readonly api: Pick<HostApi, 'assetFindUrl' | 'projectScanFolder'>
  readonly transport: { readonly serverUrl: string }
  readonly state: { readonly readiness: string; readonly sessionGeneration: number }
}

interface ProjectFaviconsDeps {
  readonly connectionFor: (hostId: string) => FaviconHost | null
  readonly connectionChanges: Pick<Listeners, 'subscribe'>
  readonly cache: Pick<ProjectFaviconCache, 'resolve'>
}

interface Slot<T> {
  value: T
  holders: number
  started: boolean
  controller: AbortController | null
  loadingFrom: FaviconHost | null
  loadingGeneration: number
  loadedFrom: FaviconHost | null
  loadedGeneration: number
}

type Load<T> = (key: string, host: FaviconHost | null, held: T, signal: AbortSignal) => Promise<T>

const NO_REPOSITORIES: readonly string[] = []

async function findProjectFavicon(api: Pick<HostApi, 'assetFindUrl'>, cwd: string, path?: string | null) {
  const paths = path ? [isAbsoluteHostPath(path) ? path : joinHostPath(cwd, path)] : faviconCandidatePaths(cwd)
  const found = cwd && cwd !== '~' && !isChat(cwd) ? await api.assetFindUrl(undefined, { paths }) : null
  return found ?? { relativeUrl: '/' + PROJECT_FAVICON_FALLBACK_MARKER, expiresAt: 0 }
}

function absoluteUrl(serverUrl: string, relativeUrl: string): string | null {
  try {
    return new URL(relativeUrl, serverUrl).toString()
  } catch {
    return null
  }
}

export class HeldReads<T> {
  private readonly slots = new Map<string, Slot<T>>()
  private stopFollowing: (() => void) | null = null

  constructor(
    private readonly deps: ProjectFaviconsDeps,
    private readonly changes: KeyedListeners,
    private readonly initial: T,
    private readonly hostIdOf: (key: string) => string,
    private readonly load: Load<T>,
  ) {}

  value(key: string): T {
    return this.slots.get(key)?.value ?? this.initial
  }

  hold(key: string): () => void {
    let slot = this.slots.get(key)
    if (!slot) {
      slot = { value: this.initial, holders: 0, started: false, controller: null, loadingFrom: null, loadingGeneration: 0, loadedFrom: null, loadedGeneration: 0 }
      this.slots.set(key, slot)
    }
    const held = slot
    held.holders += 1
    this.stopFollowing ??= this.deps.connectionChanges.subscribe(() => {
      for (const [heldKey, heldSlot] of this.slots) if (heldSlot.holders > 0) this.refresh(heldKey, heldSlot)
    })
    this.refresh(key, held)
    return () => {
      held.holders -= 1
      if (held.holders > 0) return
      held.controller?.abort()
      held.controller = null
      if (Array.from(this.slots.values()).some((other) => other.holders > 0)) return
      this.stopFollowing?.()
      this.stopFollowing = null
    }
  }

  private refresh(key: string, slot: Slot<T>): void {
    const connection = this.deps.connectionFor(this.hostIdOf(key))
    const host = connection?.state.readiness === 'ready' ? connection : null
    const generation = host?.state.sessionGeneration ?? 0
    if (slot.controller) {
      if (slot.loadingFrom === host && slot.loadingGeneration === generation) return
      if (!host) return
      slot.controller.abort()
    } else if (host ? slot.loadedFrom === host && slot.loadedGeneration === generation : slot.started) {
      return
    }
    slot.started = true
    const controller = new AbortController()
    slot.controller = controller
    slot.loadingFrom = host
    slot.loadingGeneration = generation
    void this.load(key, host, slot.value, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return
        slot.controller = null
        if (host) {
          slot.loadedFrom = host
          slot.loadedGeneration = generation
        }
        if (value === slot.value) return
        slot.value = value
        this.changes.notify(key)
      },
      () => {
        if (!controller.signal.aborted) slot.controller = null
      },
    )
  }
}

export class ProjectFavicons {
  readonly changes = new KeyedListeners()
  readonly urls: HeldReads<string | null>
  readonly repositories: HeldReads<readonly string[]>
  private readonly targets = new Map<string, ProjectFaviconTarget>()
  private readonly resolvedUrls = new Map<string, string | null>()

  constructor(deps: ProjectFaviconsDeps) {
    this.urls = new HeldReads<string | null>(deps, this.changes, null, (key) => this.targets.get(key)!.environmentId, async (key, host, _held, signal) => {
      const target = this.targets.get(key)!
      let resolved = this.resolvedUrls.get(key) ?? null
      if (host) {
        try {
          const found = await findProjectFavicon(host.api, target.cwd, target.faviconPath)
          resolved = absoluteUrl(host.transport.serverUrl, found.relativeUrl) ?? resolved
        } catch {}
        signal.throwIfAborted()
        this.resolvedUrls.set(key, resolved)
      }
      const url = await deps.cache.resolve(target, resolved, signal)
      signal.throwIfAborted()
      return isProjectFaviconFallbackUrl(resolved) ? null : url
    })
    this.repositories = new HeldReads<readonly string[]>(deps, this.changes, NO_REPOSITORIES, (key) => (JSON.parse(key) as [string, string])[0], async (key, host, held) => {
      if (!host) return held
      const [, path] = JSON.parse(key) as [string, string]
      try {
        const scan = await host.api.projectScanFolder(path)
        return scan.members.filter((member) => member.discovered && member.state === 'git').map((member) => member.path)
      } catch {
        return held
      }
    })
  }

  urlKey(target: ProjectFaviconTarget): string {
    const key = getProjectFaviconResourceKey(target.environmentId, target.cwd, target.faviconPath)
    if (!this.targets.has(key)) this.targets.set(key, { environmentId: target.environmentId, cwd: target.cwd, faviconPath: target.faviconPath ?? null })
    return key
  }

  repositoriesKey(hostId: string, path: string): string {
    return JSON.stringify([hostId, path])
  }
}
