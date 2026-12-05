import { secondsLeft } from './cli-setup-steps'

export interface CountdownClock {
  now(): number
  every(milliseconds: number, tick: () => void): () => void
}

const systemClock: CountdownClock = {
  now: () => Date.now(),
  every: (milliseconds, tick) => {
    const timer = setInterval(tick, milliseconds)
    return () => clearInterval(timer)
  },
}

export class Countdown {
  seconds = $state(0)
  private stopTimer: (() => void) | null = null

  constructor(private readonly clock: CountdownClock = systemClock) {}

  start(expiresAt: string): () => void {
    this.stop()
    const read = () => {
      this.seconds = secondsLeft(expiresAt, this.clock.now())
      if (this.seconds === 0) this.stop()
    }
    read()
    if (this.seconds > 0) this.stopTimer = this.clock.every(1000, read)
    return () => this.stop()
  }

  private stop(): void {
    this.stopTimer?.()
    this.stopTimer = null
  }
}
