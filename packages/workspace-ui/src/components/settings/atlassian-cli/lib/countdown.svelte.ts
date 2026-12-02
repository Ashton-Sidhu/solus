import { secondsLeft } from './cli-setup-steps'

/** The clock a countdown reads and the timer it ticks with; a test gives its own. */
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

/**
 * The seconds until an instant, read again once each second. The component
 * that shows it starts it when it is on screen and stops it when it goes, so
 * the clock runs only while the step shows. It stops at zero.
 */
export class Countdown {
  seconds = $state(0)
  private stopTimer: (() => void) | null = null

  constructor(private readonly clock: CountdownClock = systemClock) {}

  /** Counts down to `expiresAt` (an ISO-8601 instant). The returned function stops the clock. */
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
