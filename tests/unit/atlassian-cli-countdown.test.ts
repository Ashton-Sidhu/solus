import { afterAll, describe, expect, test } from 'bun:test'
import { SvelteRunes } from './helpers/svelte-runes'

// The countdown holds a rune: it runs compiled on Svelte's client runtime.
const runes = new SvelteRunes()
afterAll(() => runes.dispose())
const countdownModule = runes.source('atlassian-cli-countdown', 'packages/workspace-ui/src/components/settings/atlassian-cli/lib/countdown.svelte.ts', {
  './cli-setup-steps': SvelteRunes.file('packages/workspace-ui/src/components/settings/atlassian-cli/lib/cli-setup-steps.ts'),
})
const { Countdown } = await import(countdownModule) as typeof import('@solus/workspace-ui/components/settings/atlassian-cli/lib/countdown.svelte')

// docs/plans/atlassian-cli-server.md §13.4: the time left of a sign-in code
// counts down once each second, only while the step shows, and stops at zero.
// A clock that runs with no reader is a cost on every mounted conversation.

function fakeClock(start: string) {
  const clock = {
    time: Date.parse(start),
    ticks: [] as Array<() => void>,
    intervals: [] as number[],
    stopped: 0,
    now: () => clock.time,
    every: (milliseconds: number, tick: () => void) => {
      clock.intervals.push(milliseconds)
      clock.ticks.push(tick)
      return () => { clock.stopped++ }
    },
    /** One second passes and the timer fires. */
    second: () => {
      clock.time += 1000
      clock.ticks.at(-1)?.()
    },
  }
  return clock
}

describe('the countdown of a sign-in code', () => {
  test('reads the time left once each second, and stops its timer at zero', () => {
    const clock = fakeClock('2026-12-01T10:00:00Z')
    const countdown = new Countdown(clock)
    countdown.start('2026-12-01T10:00:02Z')
    expect(countdown.seconds).toBe(2)
    expect(clock.intervals).toEqual([1000])
    clock.second()
    expect(countdown.seconds).toBe(1)
    expect(clock.stopped).toBe(0)
    clock.second()
    expect(countdown.seconds).toBe(0)
    expect(clock.stopped).toBe(1)
  })

  test('a code that expired already starts no timer', () => {
    const clock = fakeClock('2026-12-01T10:00:00Z')
    const countdown = new Countdown(clock)
    countdown.start('2026-12-01T09:59:00Z')
    expect(countdown.seconds).toBe(0)
    expect(clock.intervals).toEqual([])
  })

  test('the step that goes off screen stops the timer, and a new code starts one clock, not two', () => {
    const clock = fakeClock('2026-12-01T10:00:00Z')
    const countdown = new Countdown(clock)
    const stop = countdown.start('2026-12-01T10:05:00Z')
    countdown.start('2026-12-01T10:10:00Z')
    expect(clock.stopped).toBe(1)
    expect(countdown.seconds).toBe(600)
    stop()
    expect(clock.stopped).toBe(2)
  })
})
