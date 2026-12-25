import { randomUUID } from 'node:crypto'
import { resolveHomePath } from '../platform/paths'
import type { CheckoutChange, CheckoutSnapshot, CheckoutState } from '@solus/contracts/checkout'
import { gitCheckoutFromState, sameGitCheckout, type GitCheckout, type GitState } from '@solus/contracts/types'
import { isCheckoutReadInFlight, readCheckout } from './git-helpers'
import { createWorktree, ensureBranchWorktree, fetchAndCheckoutPr, renameWorktreeBranch, type CreateWorktreeOptions } from './worktree-manager'
import type { AgentDispatcher } from '../execution/agents/agent-runner'
import type { SeatResolver } from '../execution/seats/seat-manager'
import { generateWorktreeName } from './worktree-name'
import { namesFromTitle, temporaryWorktreeBranchId } from '@solus/contracts/worktree-branch-naming'
import { capturedWorktreeBranchNamer, resolveWorktreeBranchNamer } from './worktree-branch-name'
import type { ExecutionPreferences } from '@solus/contracts/settings'
import { GitWatcher } from './git-watcher'
import { createLogger } from '../logger'

const log = createLogger('CheckoutService', 'checkout-service.ts')

export class CheckoutService {
  readonly generation = randomUUID()
  private revision = 0
  private states = new Map<string, CheckoutState>()
  private listeners = new Set<(change: CheckoutChange) => void>()
  private statusListeners = new Set<(cwd: string, status: GitState | null) => void>()
  private statuses = new Map<string, string>()
  private reads = new Map<string, Promise<CheckoutState>>()
  private pending = new Set<string>()
  private deferred = new Set<string>()
  private watched = new Set<string>()
  private disposed = false
  private watcher = new GitWatcher((cwd) => {
    if (!this.isForeground()) { this.deferred.add(cwd); return }
    void this.refresh(cwd).catch((error) => log.warn('checkout_refresh_failed', { cwd, error: String(error) }))
  })

  constructor(
    private isForeground: () => boolean = () => true,
    private readState: typeof readCheckout = readCheckout,
  ) {}

  onChange(listener: (change: CheckoutChange) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  onStatus(listener: (cwd: string, status: GitState | null) => void): () => void {
    this.statusListeners.add(listener)
    return () => { this.statusListeners.delete(listener) }
  }

  get(cwd: string): CheckoutState | undefined { return this.states.get(resolveHomePath(cwd)) }

  attach(cwd: string, checkout: GitCheckout): GitCheckout {
    cwd = resolveHomePath(cwd)
    const current = this.states.get(cwd)
    if (current) {
      if (!current.checkout) throw new Error(`Checkout is no longer available: ${cwd}`)
      return current.checkout
    }
    return this.commit(cwd, checkout, 'observed').checkout!
  }

  async create(projectRoot: string, baseBranch?: string, options?: CreateWorktreeOptions): Promise<GitCheckout> {
    const checkout = await createWorktree(resolveHomePath(projectRoot), baseBranch, options)
    return this.commit(checkout.worktreePath!, checkout, 'created').checkout!
  }

  async name(cwd: string, prompt: string, dispatcher: AgentDispatcher, seatFor: SeatResolver | undefined, preferences: ExecutionPreferences | undefined, organizationId: string): Promise<void> {
    cwd = resolveHomePath(cwd)
    const branch = this.get(cwd)?.checkout?.branch
    if (!branch) return
    const namer = await capturedWorktreeBranchNamer(cwd, branch) ?? await resolveWorktreeBranchNamer(cwd, preferences?.worktreeBranchNaming)
    if (!temporaryWorktreeBranchId(branch, namer)) return
    try {
      const name = await generateWorktreeName(dispatcher, prompt, cwd, undefined, seatFor, preferences, organizationId)
      if (name) await this.rename(cwd, branch, name)
    } catch (error) {
      log.warn('worktree_branch_rename_failed', { cwd, branch, error: String(error) })
    }
  }

  async ensureBranch(projectRoot: string, branch: string, onNote?: (note: string) => void): Promise<GitCheckout> {
    const checkout = await ensureBranchWorktree(resolveHomePath(projectRoot), branch, onNote)
    if (!checkout.worktreePath) return checkout
    return this.commit(checkout.worktreePath, checkout, 'observed').checkout!
  }

  async preparePullRequest(...args: Parameters<typeof fetchAndCheckoutPr>): ReturnType<typeof fetchAndCheckoutPr> {
    const result = await fetchAndCheckoutPr(resolveHomePath(args[0]), args[1], args[2], args[3])
    await this.refresh(result.worktreePath)
    return result
  }

  async createNamed(projectRoot: string, prompt: string, dispatcher: AgentDispatcher, signal: AbortSignal, preferences: ExecutionPreferences | undefined, organizationId: string): Promise<GitCheckout> {
    projectRoot = resolveHomePath(projectRoot)
    const { naming } = await resolveWorktreeBranchNamer(projectRoot, preferences?.worktreeBranchNaming)
    const generatedName = namesFromTitle(naming) ? await generateWorktreeName(dispatcher, prompt, projectRoot, signal, undefined, preferences, organizationId) : null
    return this.create(projectRoot, undefined, { generatedName, signal, naming: preferences?.worktreeBranchNaming })
  }

  async rename(cwd: string, previousBranch: string, name: string): Promise<CheckoutState | null> {
    cwd = resolveHomePath(cwd)
    const branch = await renameWorktreeBranch(cwd, previousBranch, name)
    if (!branch) return null
    const current = this.states.get(cwd)?.checkout
    if (!current) {
      await this.refresh(cwd)
    }
    const checkout = this.states.get(cwd)?.checkout
    if (!checkout) return null
    const state = this.commit(cwd, { ...checkout, branch }, 'renamed', { previousBranch, branch, at: Date.now() })
    log.info('worktree_branch_renamed', { cwd, ...state.lastRename, revision: state.revision })
    await this.refresh(cwd)
    return state
  }

  async refresh(cwd: string): Promise<CheckoutState> {
    cwd = resolveHomePath(cwd)
    const existing = this.reads.get(cwd)
    if (existing) { this.pending.add(cwd); return existing }
    const read = (async () => {
      do {
        this.pending.delete(cwd)
        const revision = this.states.get(cwd)?.revision
        // A read that already runs can hold older refs than these, so its result must not count as current.
        const refInputs = isCheckoutReadInFlight(cwd) ? null : this.watcher.refInputs(cwd)
        const checkoutRead = await this.readState(cwd)
        const status = checkoutRead?.status ?? null
        if (this.states.get(cwd)?.revision !== revision) { this.pending.add(cwd); continue }
        const projectRoot = this.states.get(cwd)?.checkout?.repoRoot ?? status?.repoRoot
        const checkout = status ? gitCheckoutFromState(status, checkoutRead?.checkoutRoot !== status.repoRoot ? cwd : undefined, projectRoot) : null
        this.commit(cwd, checkout, 'observed')
        this.watcher.statusRead(cwd, status, refInputs)
        const serialized = JSON.stringify(status)
        if (this.statuses.get(cwd) !== serialized) {
          this.statuses.set(cwd, serialized)
          for (const listener of this.statusListeners) listener(cwd, status)
        }
      } while (this.pending.has(cwd))
      return this.states.get(cwd)!
    })().finally(() => this.reads.delete(cwd))
    this.reads.set(cwd, read)
    return read
  }

  async snapshot(paths: string[]): Promise<CheckoutSnapshot> {
    for (const cwd of new Set(paths.length ? paths.map(resolveHomePath) : this.states.keys())) await this.refresh(cwd)
    return { generation: this.generation, revision: this.revision, states: structuredClone([...this.states.values()]) }
  }

  flushDeferred(): void {
    if (this.isForeground()) {
      for (const [cwd, state] of this.states) {
        if (state.checkout && !this.watched.has(cwd)) {
          this.watched.add(cwd)
          this.watcher.register(cwd)
          this.deferred.add(cwd)
        }
      }
    }
    const paths = [...this.deferred]
    this.deferred.clear()
    for (const cwd of paths) void this.refresh(cwd).catch((error) => log.warn('checkout_refresh_failed', { cwd, error: String(error) }))
  }

  dispose(): void {
    this.disposed = true
    this.watcher.dispose()
    this.listeners.clear()
    this.statusListeners.clear()
  }

  private watch(cwd: string): void {
    if (this.disposed || !this.isForeground() || this.watched.has(cwd)) return
    this.watched.add(cwd)
    this.watcher.register(cwd)
  }

  private commit(cwd: string, checkout: GitCheckout | null, cause: CheckoutChange['cause'], lastRename?: CheckoutState['lastRename']): CheckoutState {
    const previous = this.states.get(cwd)
    if (previous && sameGitCheckout(previous.checkout, checkout) && !lastRename) return previous
    if (previous?.checkout && checkout) {
      Object.assign(previous.checkout, checkout)
      if (!checkout.detachedHeadSha) delete previous.checkout.detachedHeadSha
    }
    const state: CheckoutState = {
      cwd, checkout: previous?.checkout && checkout ? previous.checkout : checkout,
      revision: ++this.revision,
    }
    const rename = lastRename ?? previous?.lastRename
    if (rename) state.lastRename = rename
    this.states.set(cwd, state)
    if (!checkout && this.watched.delete(cwd)) this.watcher.deregister(cwd)
    if (checkout) this.watch(cwd)
    const change: CheckoutChange = { generation: this.generation, state: structuredClone(state), cause }
    for (const listener of this.listeners) listener(change)
    return state
  }
}
