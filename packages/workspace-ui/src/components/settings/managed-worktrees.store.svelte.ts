import { SvelteMap } from 'svelte/reactivity'
import type { HostApi } from '@solus/client-core/host-api'
import type { ManagedWorktree } from '@solus/contracts/git-types'
import type { HostDiskSpace } from '@solus/contracts/host-resources'
import { keptBranchNotice, removeConfirmedWorktrees, worktreeRemovalError } from '@solus/client-core/managed-worktrees'

export type WorktreeRemovalFailure = Pick<ManagedWorktree, 'path' | 'title'> & { error: string }

type WorktreesApi = Pick<HostApi, 'managedWorktreesList' | 'managedWorktreeRemove' | 'managedWorktreeSizes' | 'hostResources'>

const SIZE_READS = 2

export class ManagedWorktreesStore {
  worktrees = $state<ManagedWorktree[]>([])
  readonly sizes = new SvelteMap<string, number | null>()
  loading = $state(false)
  loaded = $state(false)
  error = $state('')
  notice = $state('')
  isRemoving = $state(false)
  removalQueue = $state<string[]>([])
  disk = $state<HostDiskSpace | null>(null)
  private loadSequence = 0
  private sizeSequence = 0

  async load(api: WorktreesApi): Promise<void> {
    if (this.isRemoving) return
    const sequence = ++this.loadSequence
    this.loading = true
    this.error = ''
    try {
      const worktrees = await api.managedWorktreesList()
      if (sequence !== this.loadSequence) return
      this.worktrees = worktrees
      this.loaded = true
      void this.loadSizes(api, ++this.sizeSequence)
      void this.loadDisk(api, sequence)
    } catch {
      if (sequence === this.loadSequence) this.error = 'Could not load the worktrees. Try again.'
    } finally {
      if (sequence === this.loadSequence) this.loading = false
    }
  }

  private async loadDisk(api: WorktreesApi, sequence: number): Promise<void> {
    const resources = await api.hostResources().catch(() => null)
    if (sequence === this.loadSequence) this.disk = resources?.disk ?? null
  }

  private async loadSizes(api: WorktreesApi, sequence: number): Promise<void> {
    const queue = this.worktrees.map((worktree) => worktree.path).filter((path) => !this.sizes.has(path))
    const read = async () => {
      for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
        if (sequence !== this.sizeSequence) return
        const [size] = await api.managedWorktreeSizes([path]).catch(() => [{ path, bytes: null }])
        if (sequence === this.sizeSequence) this.sizes.set(path, size?.bytes ?? null)
      }
    }
    await Promise.all(Array.from({ length: SIZE_READS }, read))
  }

  removalOf(path: string): 'deleting' | 'waiting' | null {
    const at = this.removalQueue.indexOf(path)
    return at === -1 ? null : at === 0 ? 'deleting' : 'waiting'
  }

  async remove(api: WorktreesApi, worktree: ManagedWorktree): Promise<string | null> {
    const [failure] = await this.removeMany(api, [worktree])
    return failure?.error ?? null
  }

  async removeMany(api: WorktreesApi, worktrees: readonly ManagedWorktree[]): Promise<WorktreeRemovalFailure[]> {
    if (this.isRemoving) {
      return worktrees.map(({ path, title }) => ({ path, title, error: 'Another worktree is being deleted.' }))
    }
    this.isRemoving = true
    this.removalQueue = worktrees.map((worktree) => worktree.path)
    this.notice = ''
    this.loadSequence++
    this.loading = false
    const failures: WorktreeRemovalFailure[] = []
    const notices: string[] = []
    try {
      for await (const { worktree, result } of removeConfirmedWorktrees(api, worktrees)) {
        const queued = this.removalQueue.indexOf(worktree.path)
        if (queued !== -1) this.removalQueue.splice(queued, 1)
        const index = this.worktrees.findIndex((each) => each.path === worktree.path)
        if (result.status === 'removed') {
          if (index !== -1) this.worktrees.splice(index, 1)
          this.sizes.delete(worktree.path)
          if (result.disk !== undefined) this.disk = result.disk
          if (result.branchError) notices.push(keptBranchNotice(worktree, result.branchError))
        } else {
          const current = this.worktrees[index]
          if (current && result.status === 'unsaved') {
            current.hasUncommittedWork = result.hasUncommittedWork
            current.isStatusUnknown = result.isStatusUnknown
            current.hasUnmergedCommits = result.hasUnmergedCommits
          }
          if (current && result.status === 'in_use') current.sessions = result.sessions
          failures.push({ path: worktree.path, title: worktree.title, error: worktreeRemovalError(result) })
        }
      }
      return failures
    } finally {
      this.notice = notices.join('\n')
      this.removalQueue = []
      this.isRemoving = false
    }
  }
}

const stores = new Map<string, ManagedWorktreesStore>()
export function managedWorktreesForHost(serverId: string): ManagedWorktreesStore {
  let store = stores.get(serverId)
  if (!store) {
    store = new ManagedWorktreesStore()
    stores.set(serverId, store)
  }
  return store
}
