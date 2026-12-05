import { organizationOfSession } from '../../data/sessions/session-records'
import { createLogger } from '../../logger'
import { type ExecutionPreferences } from '@solus/contracts/settings'
import { setSessionBranch } from '../../db/session-indexer'
import { moveSessionLineageThread, resolveSessionLineageById } from '../../data/sessions/session-lineage'
import type { GitCheckout } from '@solus/contracts/types'
import { isTaskFolderPath } from '@solus/contracts/codebases'
import { type Actor } from '../../admission/actor'
import type { SessionRuntime, SessionRunRequest } from '../session-runtime'

const log = createLogger('SessionRuntime', 'session-checkouts.ts')

export class SessionCheckouts {
  worktreeMoves = new Map<string, AbortController>()
  private movedCheckouts = new Set<string>()
  sessionCheckoutPaths = new Map<string, string>()
  private heldMoves = new Map<string, () => Promise<void>>()

  constructor(private readonly rt: SessionRuntime) {
    rt.checkouts.onChange(({ state }) => {
      for (const [sessionId, cwd] of this.sessionCheckoutPaths) {
        if (cwd !== state.cwd) continue
        const gitContext = rt.checkouts.get(cwd)?.checkout ?? undefined
        const session = rt.activeSessions.get(sessionId)
        if (session) {
          session.gitContext = gitContext
          if (session.runInput) session.runInput.gitContext = gitContext ?? null
        }
        if (gitContext?.branch) setSessionBranch(sessionId, gitContext.branch)
        if (gitContext) rt.publish(sessionId, { type: 'git_context', cwd, gitContext })
      }
    })
    rt.checkouts.onStatus((cwd, state) => {
      for (const [sessionId, path] of this.sessionCheckoutPaths) {
        if (path === cwd) rt.publish(sessionId, { type: 'git_status', cwd, state })
      }
    })
  }

  async nameWorktreeBranch(sessionId: string, checkout: GitCheckout, prompt: string, actor: Actor | undefined, preferences?: ExecutionPreferences): Promise<void> {
    if (!checkout.worktreePath) return
    this.setSessionGitEnvironment(sessionId, checkout.worktreePath, checkout)
    if (isTaskFolderPath(checkout.worktreePath)) {
      await this.rt.taskFolders.nameBranch(sessionId, checkout.worktreePath, prompt, actor, preferences)
      return
    }
    await this.rt.checkouts.name(checkout.worktreePath, prompt, this.rt, (provider) => this.rt.seatForTurn(actor, provider), preferences, await organizationOfSession(sessionId))
  }

  trackWorktreeMove(sessionId: string, controller: AbortController): () => void {
    if (this.rt.workspaceMoves.has(sessionId)) throw new Error('Wait for the session to move before changing its worktree.')
    this.worktreeMoves.set(sessionId, controller)
    return () => { if (this.worktreeMoves.get(sessionId) === controller) this.worktreeMoves.delete(sessionId) }
  }

  moveSessionCheckout(sessionId: string, directory: string, checkout: GitCheckout): void {
    this.setSessionGitEnvironment(sessionId, directory, checkout)
    this.movedCheckouts.add(sessionId)
    this.rt.publish(sessionId, { type: 'git_context', cwd: this.sessionCheckoutPaths.get(sessionId) ?? directory, gitContext: this.getGitContext(sessionId) ?? checkout })
  }

  holdNextTurn(sessionId: string, finish: (() => Promise<void>) | null): void {
    if (finish) this.heldMoves.set(sessionId, finish)
    else this.heldMoves.delete(sessionId)
  }

  async finishHeldMove(sessionId: string): Promise<void> {
    await this.heldMoves.get(sessionId)?.()
  }

  continueInMovedCheckout(request: SessionRunRequest): SessionRunRequest {
    const { sessionId, input } = request
    const moved = this.movedCheckouts.delete(sessionId)
    const active = resolveSessionLineageById(sessionId)?.active
    const backend = active ? this.rt.backends.get(active.provider) : undefined
    if (moved) {
      const checkout = this.getGitContext(sessionId)
      const directory = this.sessionCheckoutPaths.get(sessionId)
      if (!active?.providerSessionId || !checkout || !directory) return request
      if (backend?.resumesInAnotherDirectory) {
        log.info('moved_checkout_resume', { sessionId, directory })
        moveSessionLineageThread({ sessionId, providerSessionId: active.providerSessionId, cwd: directory })
        return {
          ...request,
          target: { kind: 'session', sessionId },
          input: {
            ...input,
            provider: active.provider,
            agentSessionId: active.providerSessionId,
            forked: false,
            gitContext: checkout,
            workingDirectory: directory,
          },
        }
      }
      if (input.forked) return request
      log.info('moved_checkout_fork', { sessionId, directory })
      return {
        ...request,
        target: { kind: 'new-session' },
        input: {
          ...input,
          provider: active.provider,
          agentSessionId: active.providerSessionId,
          forked: true,
          forkExcludeLatestTurn: false,
          gitContext: checkout,
          workingDirectory: directory,
        },
      }
    }
    return request
  }

  setSessionGitEnvironment(sessionId: string, cwd: string, gitContext: GitCheckout | null): void {
    if (!sessionId) return
    const session = this.rt.activeSessions.get(sessionId)
    if (!gitContext || !cwd || cwd === '~') {
      this.sessionCheckoutPaths.delete(sessionId)
      if (session) session.gitContext = undefined
      return
    }
    const checkoutCwd = gitContext.worktreePath ?? cwd
    this.sessionCheckoutPaths.set(sessionId, checkoutCwd)
    const checkout = this.rt.checkouts.attach(checkoutCwd, gitContext)
    if (session) {
      session.gitContext = checkout
      if (session.runInput) session.runInput.gitContext = checkout
    }
  }

  listGitContexts(): GitCheckout[] {
    const contexts: GitCheckout[] = []
    for (const cwd of new Set(this.sessionCheckoutPaths.values())) {
      const checkout = this.rt.checkouts.get(cwd)?.checkout
      if (checkout?.worktreePath) contexts.push({ ...checkout })
    }
    return contexts
  }

  getGitContext(sessionId: string): GitCheckout | undefined {
    const cwd = this.sessionCheckoutPaths.get(sessionId)
    return cwd ? this.rt.checkouts.get(cwd)?.checkout ?? undefined : undefined
  }
}
