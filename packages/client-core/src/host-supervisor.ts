
import type { HostWaitState } from '@solus/contracts/host-socket'
import type { HostSessionChange } from './host-facts'
import { HOST_WAIT_GRACE_MS, UNREACHABLE_AFTER_MS, type LinkReadiness, type RefusedReason } from './host-readiness'

export type DialOutcome =
  | { kind: 'accepted'; recovered: boolean }
  | { kind: 'dropped'; isRestart?: boolean }
  | { kind: 'host-waiting'; state: HostWaitState; phase: string | null }
  | { kind: 'dial-failed'; isRestart?: boolean; isWaitReady?: boolean; isUnavailable?: boolean }
  | { kind: 'auth-blocked' }
  | { kind: 'identity-mismatch' }

export interface SupervisedTransport {
  start(): void
  probe(): Promise<void>
  setUnreachable(unreachable: boolean): void
}

const BASE_DELAY_MS = 1_000
const MAX_DELAY_MS = 30_000
const JITTER_FACTOR = 0.5
export const RESTART_DIAL_JITTER_MS = 500
export const RESTART_DIAL_WINDOW_MS = 120_000

export function ladderDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1))
  const jitter = (random() * 2 - 1) * JITTER_FACTOR * base
  return Math.max(0, Math.min(MAX_DELAY_MS, Math.round(base + jitter)))
}

export interface HostSupervisorOptions {
  transport: SupervisedTransport
  onReadinessChange?: (readiness: LinkReadiness, attempt: number) => void
  onSessionChange?: (change: HostSessionChange) => void
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
  random?: () => number
  now?: () => number
}

export class HostSupervisor {
  readiness: LinkReadiness = 'checking'
  attempt = 0
  refusedReason: RefusedReason | null = null
  lastSeenAt: number | null = null
  away = false
  sessionGeneration = 0
  waitState: HostWaitState | null = null
  waitPhase: string | null = null

  private hasConnected = false
  private isHostRestarting = false
  private dialInFlight = false
  private started = false
  private downSince: number | null = null
  private graceDurationMs = UNREACHABLE_AFTER_MS
  private restartDialUntil: number | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private graceTimer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false

  constructor(private readonly options: HostSupervisorOptions) {}

  start(): void {
    if (this.destroyed || this.dialInFlight || this.readiness === 'ready') return
    if (!this.started) {
      this.started = true
      this.beginGrace()
    }
    this.dial()
  }

  dialNow(): void {
    if (this.destroyed) return
    if (this.refusedReason === 'identity-mismatch') return
    this.refusedReason = null
    this.waitState = null
    this.waitPhase = null
    this.attempt = 0
    this.started = true
    this.clearRetryTimer()
    if (!this.isHostRestarting) this.beginGrace()
    this.setReadiness(this.waitingReadiness())
    this.dial()
  }

  report(outcome: DialOutcome): void {
    if (this.destroyed) return
    switch (outcome.kind) {
      case 'accepted':
        this.handleAccepted(outcome.recovered)
        return
      case 'host-waiting':
        this.handleHostWaiting(outcome.state, outcome.phase)
        return
      case 'dropped':
      case 'dial-failed':
        this.handleClosed(outcome)
        return
      case 'auth-blocked':
      case 'identity-mismatch':
        this.handleRefused(outcome.kind)
        return
    }
  }

  private handleAccepted(recovered: boolean): void {
    this.dialInFlight = false
    this.isHostRestarting = false
    this.waitState = null
    this.waitPhase = null
    this.restartDialUntil = null
    this.clearRetryTimer()
    this.clearGraceTimer()
    this.downSince = null
    if (this.hasConnected && !recovered) this.sessionGeneration += 1
    const change = this.hasConnected && recovered ? 'recovered' : 'fresh'
    this.hasConnected = true
    this.attempt = 0
    this.refusedReason = null
    this.options.onSessionChange?.(change)
    this.setReadiness('ready')
  }

  private handleHostWaiting(state: HostWaitState, phase: string | null): void {
    this.clearRetryTimer()
    if (this.readiness === 'unreachable') return
    const waitChanged = this.waitState !== state || this.waitPhase !== phase
    this.isHostRestarting = false
    this.waitState = state
    this.waitPhase = phase
    this.attempt = 0
    this.restartDialUntil = this.now() + RESTART_DIAL_WINDOW_MS
    this.beginGrace(HOST_WAIT_GRACE_MS)
    const next = this.waitingReadiness()
    if (this.readiness === next && waitChanged) this.options.onReadinessChange?.(next, this.attempt)
    else this.setReadiness(next)
  }

  private handleClosed(outcome: Extract<DialOutcome, { kind: 'dropped' | 'dial-failed' }>): void {
    this.dialInFlight = false
    if (outcome.kind === 'dropped' && outcome.isRestart && this.readiness === 'ready') this.awaitRestart()
    else if (outcome.kind === 'dial-failed' && outcome.isRestart) this.redialAfterWaitReady(outcome.isWaitReady ?? false)
    else if (outcome.kind === 'dial-failed' && outcome.isUnavailable) this.handleUnavailable()
    else this.handleDown()
  }

  private handleRefused(kind: 'auth-blocked' | 'identity-mismatch'): void {
    this.dialInFlight = false
    if (this.readiness === 'ready') this.lastSeenAt = this.now()
    this.isHostRestarting = false
    this.waitState = null
    this.waitPhase = null
    this.restartDialUntil = null
    this.refusedReason = kind === 'auth-blocked' ? 'auth' : 'identity-mismatch'
    this.options.onSessionChange?.('lost')
    this.clearRetryTimer()
    this.clearGraceTimer()
    this.setReadiness('refused')
  }

  handleWakeSignal(signal: 'resume' | 'activation'): void {
    if (this.destroyed || this.refusedReason) return
    if (this.readiness === 'ready' && !this.isHostRestarting) {
      if (signal !== 'resume') return
      void this.options.transport.probe().catch(() => {
        if (!this.destroyed && !this.refusedReason) this.dialNow()
      })
      return
    }
    if (signal === 'resume') {
      this.dialNow()
      return
    }
    if (this.dialInFlight) return
    if (this.retryTimer) {
      this.clearRetryTimer()
      this.dial()
    }
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.clearRetryTimer()
    this.clearGraceTimer()
  }

  private dial(): void {
    this.dialInFlight = true
    if (this.readiness !== 'unreachable') this.setReadiness(this.waitingReadiness())
    this.options.transport.start()
  }

  private handleDown(): void {
    const wasWaiting = this.waitState !== null
    this.waitState = null
    this.waitPhase = null
    if (!this.isHostRestarting) {
      if (this.readiness === 'ready') {
        this.lastSeenAt = this.now()
        this.beginGrace()
      } else if (wasWaiting) {
        this.beginGrace()
      }
      if (!wasWaiting) this.options.onSessionChange?.('lost')
    }
    this.scheduleNextDial()
  }

  private handleUnavailable(): void {
    this.restartDialUntil = null
    if (this.readiness === 'ready') this.lastSeenAt = this.now()
    this.clearGraceTimer()
    this.downSince = null
    this.endGrace()
    this.scheduleNextDial()
  }

  private redialAfterWaitReady(immediate = false): void {
    this.attempt = 0
    this.restartDialUntil = this.now() + RESTART_DIAL_WINDOW_MS
    this.clearRetryTimer()
    if (immediate) {
      if (!this.destroyed && !this.refusedReason) this.dial()
      return
    }
    const setTimeoutFn = this.options.setTimeoutFn ?? setTimeout
    this.retryTimer = setTimeoutFn(() => {
      this.retryTimer = null
      if (this.destroyed || this.refusedReason) return
      this.dial()
    }, Math.round((this.options.random ?? Math.random)() * RESTART_DIAL_JITTER_MS))
  }

  private awaitRestart(): void {
    this.isHostRestarting = true
    this.lastSeenAt = this.now()
    this.restartDialUntil = this.now() + RESTART_DIAL_WINDOW_MS
    this.beginGrace()
    this.clearRetryTimer()
    const setTimeoutFn = this.options.setTimeoutFn ?? setTimeout
    this.retryTimer = setTimeoutFn(() => {
      this.retryTimer = null
      if (this.destroyed || this.refusedReason) return
      this.dial()
    }, Math.round((this.options.random ?? Math.random)() * RESTART_DIAL_JITTER_MS))
  }

  private scheduleNextDial(): void {
    if (this.retryTimer) return
    this.attempt += 1
    if (this.readiness !== 'unreachable') {
      if (this.isPastGrace()) this.endGrace()
      else this.setReadiness(this.waitingReadiness())
    }
    const setTimeoutFn = this.options.setTimeoutFn ?? setTimeout
    this.retryTimer = setTimeoutFn(() => {
      this.retryTimer = null
      if (this.destroyed || this.refusedReason) return
      this.dial()
    }, ladderDelayMs(this.isInRestartWindow() ? 1 : this.attempt, this.options.random))
  }

  private waitingReadiness(): LinkReadiness {
    if (this.isHostRestarting) return 'ready'
    return this.hasConnected ? 'reconnecting' : 'checking'
  }

  private beginGrace(durationMs = UNREACHABLE_AFTER_MS): void {
    this.downSince = this.now()
    this.graceDurationMs = durationMs
    this.clearGraceTimer()
    const setTimeoutFn = this.options.setTimeoutFn ?? setTimeout
    this.graceTimer = setTimeoutFn(() => {
      this.graceTimer = null
      if (this.destroyed) return
      if (this.readiness === 'checking' || this.readiness === 'reconnecting' || this.isHostRestarting) this.endGrace()
    }, durationMs)
  }

  private endGrace(): void {
    const hadWait = this.waitState !== null
    this.waitState = null
    this.waitPhase = null
    if (this.isHostRestarting || hadWait) {
      this.isHostRestarting = false
      this.options.onSessionChange?.('lost')
    }
    this.setReadiness('unreachable')
  }

  private isInRestartWindow(): boolean {
    return this.restartDialUntil !== null && this.now() < this.restartDialUntil
  }

  private isPastGrace(): boolean {
    return this.downSince !== null && this.now() - this.downSince >= this.graceDurationMs
  }

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  private clearRetryTimer(): void {
    if (!this.retryTimer) return
    const clearTimeoutFn = this.options.clearTimeoutFn ?? clearTimeout
    clearTimeoutFn(this.retryTimer)
    this.retryTimer = null
  }

  private clearGraceTimer(): void {
    if (!this.graceTimer) return
    const clearTimeoutFn = this.options.clearTimeoutFn ?? clearTimeout
    clearTimeoutFn(this.graceTimer)
    this.graceTimer = null
  }

  private setReadiness(readiness: LinkReadiness): void {
    const changed = this.readiness !== readiness
    if (!changed && readiness !== 'reconnecting' && readiness !== 'checking') return
    if (changed && (readiness === 'unreachable' || this.readiness === 'unreachable')) {
      this.options.transport.setUnreachable(readiness === 'unreachable')
    }
    this.readiness = readiness
    if (readiness === 'ready') this.away = false
    else if (readiness === 'unreachable' || readiness === 'refused') this.away = true
    this.options.onReadinessChange?.(readiness, this.attempt)
  }
}
