import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import {
  PAIR_APPROVAL_MAX_OPEN,
  PAIR_APPROVAL_TTL_MS,
  PAIR_APPROVAL_WAIT_MS,
  type PairApprovalDecision,
  type PairApprovalRequest,
} from '@solus/contracts/add-machine'
import { createLogger } from '../logger'
import { issueSessionToken, revokeSessionToken } from './auth'

const log = createLogger('main', 'pair-approvals')

const SETTLED_KEEP_MS = 2 * PAIR_APPROVAL_WAIT_MS

export type PairApprovalOutcome =
  | { status: 'pending' }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'approved'; granted: string }

type RequestState =
  | { kind: 'pending' }
  | { kind: 'denied'; keepUntil: number }
  | { kind: 'expired'; keepUntil: number }
  | { kind: 'approved'; keepUntil: number; granted: string }

export interface ApprovalGrant {
  issue(): string
  withdraw(granted: string): void
}

interface ApprovalEntry {
  view: PairApprovalRequest
  waitTokenHash: Buffer
  grant: ApprovalGrant
  state: RequestState
  wake: Set<() => void>
}

export interface PairApprovalsOptions {
  now?: () => number
  waitMs?: number
}

export class PairApprovals {
  private readonly entries = new Map<string, ApprovalEntry>()
  private readonly listeners = new Set<(approvals: PairApprovalRequest[]) => void>()
  private readonly now: () => number
  private readonly waitMs: number

  constructor(options: PairApprovalsOptions = {}) {
    this.now = options.now ?? Date.now
    this.waitMs = options.waitMs ?? PAIR_APPROVAL_WAIT_MS
  }

  start(input: { deviceLabel: string; checkCode: string; fromAddress: string; replacesSessionToken?: string; grant?: ApprovalGrant }): { request: PairApprovalRequest; waitToken: string } | null {
    this.sweep()
    const asksAgain = [...this.entries.values()].filter((entry) =>
      entry.state.kind === 'pending' && entry.view.deviceLabel === input.deviceLabel && entry.view.fromAddress === input.fromAddress)
    if (this.openViews().length - asksAgain.length >= PAIR_APPROVAL_MAX_OPEN) return null
    const now = this.now()
    for (const entry of asksAgain) {
      entry.state = { kind: 'expired', keepUntil: now + SETTLED_KEEP_MS }
      log.info('pair_approval_superseded', { requestId: entry.view.requestId })
      this.sweepAt(entry.state.keepUntil)
      for (const wake of entry.wake) wake()
    }
    const waitToken = randomBytes(32).toString('base64url')
    const view: PairApprovalRequest = {
      requestId: randomBytes(12).toString('hex'),
      checkCode: input.checkCode,
      deviceLabel: input.deviceLabel,
      fromAddress: input.fromAddress,
      requestedAt: now,
      expiresAt: now + PAIR_APPROVAL_TTL_MS,
    }
    this.entries.set(view.requestId, {
      view,
      waitTokenHash: hashOf(waitToken),
      grant: input.grant ?? deviceGrant(input.deviceLabel, input.replacesSessionToken, this.now),
      state: { kind: 'pending' },
      wake: new Set(),
    })
    this.sweepAt(view.expiresAt)
    log.info('pair_approval_requested', { requestId: view.requestId, deviceLabel: view.deviceLabel, fromAddress: view.fromAddress })
    this.notify()
    return { request: { ...view }, waitToken }
  }

  list(): PairApprovalRequest[] {
    this.sweep()
    return this.openViews()
  }

  decide(requestId: string, decision: PairApprovalDecision): boolean {
    this.sweep()
    const entry = this.entries.get(requestId)
    if (!entry || entry.state.kind !== 'pending') return false
    const keepUntil = this.now() + SETTLED_KEEP_MS
    if (decision === 'approve') {
      entry.state = { kind: 'approved', keepUntil, granted: entry.grant.issue() }
    } else {
      entry.state = { kind: 'denied', keepUntil }
    }
    log.info('pair_approval_decided', { requestId, decision })
    this.sweepAt(keepUntil)
    this.settled(entry)
    return true
  }

  async wait(requestId: string, waitToken: string, signal?: AbortSignal): Promise<PairApprovalOutcome> {
    this.sweep()
    const entry = this.entries.get(requestId)
    if (!entry || !timingSafeEqual(entry.waitTokenHash, hashOf(waitToken))) return { status: 'expired' }
    if (entry.state.kind === 'pending') await this.changeOf(entry, signal)
    this.sweep()
    const state = entry.state
    if (state.kind === 'pending') return { status: 'pending' }
    if (this.entries.get(requestId) === entry) this.entries.delete(requestId)
    if (state.kind === 'approved') return { status: 'approved', granted: state.granted }
    return { status: state.kind === 'denied' ? 'denied' : 'expired' }
  }

  subscribe(listener: (approvals: PairApprovalRequest[]) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  sweep(): void {
    const now = this.now()
    let openChanged = false
    for (const [requestId, entry] of this.entries) {
      const state = entry.state
      if (state.kind === 'pending') {
        if (now < entry.view.expiresAt) continue
        entry.state = { kind: 'expired', keepUntil: now + SETTLED_KEEP_MS }
        log.info('pair_approval_expired', { requestId })
        openChanged = true
        this.sweepAt(entry.state.keepUntil)
        for (const wake of entry.wake) wake()
        continue
      }
      if (now < state.keepUntil) continue
      this.entries.delete(requestId)
      if (state.kind === 'approved') {
        entry.grant.withdraw(state.granted)
        log.info('pair_approval_uncollected', { requestId })
      }
    }
    if (openChanged) this.notify()
  }

  private settled(entry: ApprovalEntry): void {
    for (const wake of entry.wake) wake()
    this.notify()
  }

  private notify(): void {
    if (!this.listeners.size) return
    const approvals = this.openViews()
    for (const listener of this.listeners) listener(approvals)
  }

  private openViews(): PairApprovalRequest[] {
    return [...this.entries.values()].filter((entry) => entry.state.kind === 'pending').map((entry) => ({ ...entry.view }))
  }

  private changeOf(entry: ApprovalEntry, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        entry.wake.delete(done)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, Math.max(0, Math.min(this.waitMs, entry.view.expiresAt - this.now())))
      entry.wake.add(done)
      signal?.addEventListener('abort', done, { once: true })
      if (signal?.aborted) done()
    })
  }

  private sweepAt(at: number): void {
    setTimeout(() => this.sweep(), Math.max(0, at - this.now()) + 10).unref?.()
  }
}

function deviceGrant(deviceLabel: string, replacesSessionToken: string | undefined, now: () => number): ApprovalGrant {
  return {
    issue: () => {
      const { token } = issueSessionToken(deviceLabel, now())
      const replaced = replacesSessionToken ? revokeSessionToken(replacesSessionToken) : false
      log.info('pair_session_issued', { deviceLabel, approval: true, replaced })
      return token
    },
    withdraw: (token) => { revokeSessionToken(token) },
  }
}

function hashOf(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}
