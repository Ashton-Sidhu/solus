import type { RunHandle } from '../agents/agent-backend'
import type { SessionTurnFailure } from '@solus/contracts/session-execution'
import type { TurnOutcome, TurnPhase } from './derived-status'

export class Turn {
  failure: SessionTurnFailure | null = null
  private readonly controller = new AbortController()
  private readonly cancels = new Set<() => boolean>()
  private isStopOpen = true
  private settledOutcome: TurnOutcome | null = null
  private isSettlementSent = false
  private isParkedOnLimit = false
  private isHandedToQueue = false

  constructor(readonly id: string, private current: 'starting' | 'running') {}

  get phase(): TurnPhase {
    return this.settledOutcome ? { phase: 'settled', outcome: this.settledOutcome } : { phase: this.current }
  }

  get outcome(): TurnOutcome | null {
    return this.settledOutcome
  }

  get isSettled(): boolean {
    return this.settledOutcome !== null
  }

  get wasStopped(): boolean {
    return this.signal.aborted || this.settledOutcome === 'interrupted'
  }

  get isParked(): boolean {
    return this.isParkedOnLimit
  }

  get isTakenOverByQueue(): boolean {
    return this.isHandedToQueue
  }

  markRunning(): void {
    this.current = 'running'
  }

  settle(outcome: TurnOutcome): boolean {
    const isFirst = this.settledOutcome === null
    this.settledOutcome = outcome
    return isFirst
  }

  park(): void {
    this.isParkedOnLimit = true
  }

  handOverToQueue(isTakingOver: boolean): void {
    this.isHandedToQueue = isTakingOver
  }

  claimSettlement(): boolean {
    if (this.isSettlementSent) return false
    this.isSettlementSent = true
    return true
  }

  get signal(): AbortSignal {
    return this.controller.signal
  }

  get isStoppable(): boolean {
    return this.isStopOpen
  }

  onStop(cancel: () => boolean): () => void {
    this.cancels.add(cancel)
    return () => { this.cancels.delete(cancel) }
  }

  stop(): boolean {
    let hasStopped = false
    for (const cancel of this.cancels) hasStopped = cancel() || hasStopped
    if (!hasStopped) return false
    if (!this.signal.aborted) this.controller.abort(new Error('Interrupted'))
    return true
  }

  closeStop(): void {
    this.isStopOpen = false
    this.cancels.clear()
  }
}

export class Turns {
  private readonly newest = new Map<string, Turn>()
  private readonly runs = new WeakMap<RunHandle, Turn>()

  constructor(private readonly onBegin: (sessionId: string, turn: Turn) => void = () => {}) {}

  begin(sessionId: string, options: { id?: string; phase?: 'starting' | 'running' } = {}): Turn {
    const turn = new Turn(options.id ?? crypto.randomUUID(), options.phase ?? 'starting')
    this.newest.set(sessionId, turn)
    this.onBegin(sessionId, turn)
    return turn
  }

  current(sessionId: string): Turn | undefined {
    return this.newest.get(sessionId)
  }

  stoppable(sessionId: string): Turn | undefined {
    const turn = this.newest.get(sessionId)
    return turn?.isStoppable ? turn : undefined
  }

  bindRun(handle: RunHandle, turn: Turn): void {
    this.runs.set(handle, turn)
  }

  ofRun(handle: RunHandle): Turn | undefined {
    return this.runs.get(handle)
  }

  restoreAfterFailedLaunch(sessionId: string, attempted: Turn, previous: Turn | undefined): void {
    if (this.current(sessionId) !== attempted) return
    if (previous) this.newest.set(sessionId, previous)
    else this.clear(sessionId)
  }

  clear(sessionId: string): void {
    this.newest.delete(sessionId)
  }
}
