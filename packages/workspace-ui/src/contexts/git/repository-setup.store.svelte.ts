import type { HostApi } from '@solus/client-core/host-api'
import { hostKey } from '@solus/client-core/host-key'
import { SvelteSet } from 'svelte/reactivity'
import type {
  GithubPublishRepositoryRequest,
  GithubPublishRepositoryResult,
  GitRepositoryStatus,
  IpcContext,
} from '@solus/contracts/types'

/**
 * Renderer authority for "Initialize Git" and "Publish to GitHub" — the
 * non-repository / no-primary-remote empty states. Keyed by host + cwd so two
 * tabs pointed at different projects never share loading or error state. A
 * null cwd is a new chat: it has no folder, so nothing is read or changed.
 */
export class RepositorySetupStore {
  private statusByKey = $state<Record<string, GitRepositoryStatus | null>>({})
  private inflight = new Map<string, Promise<GitRepositoryStatus | null>>()
  private initializingKeys = new SvelteSet<string>()
  private publishingKeys = new SvelteSet<string>()
  private initErrorByKey = $state<Record<string, string | null>>({})
  private publishErrorByKey = $state<Record<string, string | null>>({})
  private publishResultByKey = $state<Record<string, GithubPublishRepositoryResult | null>>({})
  private githubConnectedByKey = $state<Record<string, boolean>>({})
  private connectionInflight = new Set<string>()

  statusFor(serverId: string, cwd: string | null): GitRepositoryStatus | null | undefined {
    return cwd === null ? null : this.statusByKey[hostKey(serverId, cwd)]
  }

  /** Whether the host can publish to GitHub, or null while the probe is out. */
  githubConnectedFor(serverId: string, cwd: string | null): boolean | null {
    return cwd === null ? null : this.githubConnectedByKey[hostKey(serverId, cwd)] ?? null
  }


  isInitializing(serverId: string, cwd: string | null): boolean {
    return cwd !== null && this.initializingKeys.has(hostKey(serverId, cwd))
  }

  isPublishing(serverId: string, cwd: string | null): boolean {
    return cwd !== null && this.publishingKeys.has(hostKey(serverId, cwd))
  }

  initErrorFor(serverId: string, cwd: string | null): string | null {
    return cwd === null ? null : this.initErrorByKey[hostKey(serverId, cwd)] ?? null
  }

  publishErrorFor(serverId: string, cwd: string | null): string | null {
    return cwd === null ? null : this.publishErrorByKey[hostKey(serverId, cwd)] ?? null
  }

  lastPublishResultFor(serverId: string, cwd: string | null): GithubPublishRepositoryResult | null {
    return cwd === null ? null : this.publishResultByKey[hostKey(serverId, cwd)] ?? null
  }

  /** Read a checkout's repository status once per client: a Git section that
   *  mounts again on a tab switch reads what is held. `refresh` reads again,
   *  as the manual Git refresh, Initialize Git, and Publish do. */
  ensure(api: HostApi, serverId: string, cwd: string | null): void {
    if (cwd === null) return
    const key = hostKey(serverId, cwd)
    if (key in this.statusByKey || this.inflight.has(key)) return
    void this.refresh(api, serverId, cwd)
  }

  async refresh(api: HostApi, serverId: string, cwd: string | null): Promise<GitRepositoryStatus | null> {
    if (cwd === null) return null
    const key = hostKey(serverId, cwd)
    const existing = this.inflight.get(key)
    if (existing) return existing
    const pending = api.gitRepositoryStatus(cwd)
      .then((status) => {
        this.statusByKey[key] = status
        return status
      })
      .catch(() => this.statusByKey[key] ?? null)
      .finally(() => {
        if (this.inflight.get(key) === pending) this.inflight.delete(key)
      })
    this.inflight.set(key, pending)
    return pending
  }

  /** Read the GitHub connection once per client (`refreshGithubConnection`). */
  ensureGithubConnection(api: HostApi, serverId: string, ctx: IpcContext, cwd: string | null): void {
    if (cwd === null || hostKey(serverId, cwd) in this.githubConnectedByKey) return
    void this.refreshGithubConnection(api, serverId, ctx, cwd)
  }

  /**
   * Reads the GitHub connection once per host + cwd. Both the Git rows and the
   * setup card need it to choose between "Publish to GitHub…" and
   * "Connect GitHub…", so it is answered here rather than in each surface.
   */
  async refreshGithubConnection(api: HostApi, serverId: string, ctx: IpcContext, cwd: string | null): Promise<void> {
    if (cwd === null) return
    const key = hostKey(serverId, cwd)
    if (this.connectionInflight.has(key)) return
    this.connectionInflight.add(key)
    try {
      const result = await api.providerStatus(ctx)
      this.githubConnectedByKey[key] = result.connected
    } catch {
      this.githubConnectedByKey[key] = false
    } finally {
      this.connectionInflight.delete(key)
    }
  }

  async initialize(api: HostApi, serverId: string, cwd: string | null): Promise<boolean> {
    if (cwd === null) return false
    const key = hostKey(serverId, cwd)
    if (this.initializingKeys.has(key)) return false
    this.initializingKeys.add(key)
    this.initErrorByKey[key] = null
    try {
      await api.gitInitRepository(cwd)
      await this.refresh(api, serverId, cwd)
      return true
    } catch (err) {
      this.initErrorByKey[key] = err instanceof Error ? err.message : String(err)
      return false
    } finally {
      this.initializingKeys.delete(key)
    }
  }

  async publish(
    api: HostApi,
    serverId: string,
    ctx: IpcContext,
    cwd: string | null,
    request: GithubPublishRepositoryRequest,
  ): Promise<GithubPublishRepositoryResult | null> {
    if (cwd === null) return null
    const key = hostKey(serverId, cwd)
    if (this.publishingKeys.has(key)) return null
    this.publishingKeys.add(key)
    this.publishErrorByKey[key] = null
    try {
      const result = await api.githubPublishRepository(ctx, request)
      this.publishResultByKey[key] = result
      await this.refresh(api, serverId, cwd)
      return result
    } catch (err) {
      this.publishErrorByKey[key] = err instanceof Error ? err.message : String(err)
      return null
    } finally {
      this.publishingKeys.delete(key)
    }
  }

  clearPublishResult(serverId: string, cwd: string | null): void {
    if (cwd === null) return
    const key = hostKey(serverId, cwd)
    this.publishResultByKey[key] = null
    this.publishErrorByKey[key] = null
  }
}

export const repositorySetupStore = new RepositorySetupStore()
