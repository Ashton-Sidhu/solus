import { describe, expect, test } from 'bun:test'
import {
  hideHostLoad,
  hostLoadNotice,
  nextHostLoadDismissalExpiry,
  readHostLoadDismissals,
  shownHostLoadKinds,
  tomorrowMorning,
} from '@solus/client-core/host-load-notice'
import type { HostLoad } from '@solus/contracts/host-resources'

// docs/host-load-warnings.md: a person hides a machine load warning on this
// device until the episode clears, for an hour, or until tomorrow morning.

const HOUR = 60 * 60 * 1000
const now = new Date(2026, 10, 29, 15, 30).getTime()
const overloaded = (since: number): HostLoad => ({ severeSince: { cpu: since }, diskAvailableBytes: null })
const shown = (hostId: string, load: HostLoad) => ({ hostId, load, kinds: shownHostLoadKinds([], hostId, load, now) })

describe('machine load dismissals', () => {
  test('"until it clears" hides this episode; the problem returning shows it again', () => {
    const first = overloaded(1_000)
    const dismissals = hideHostLoad([], [shown('host-a', first)], 'untilClear', now)
    expect(shownHostLoadKinds(dismissals, 'host-a', first, now + 10 * HOUR)).toEqual([])
    expect(shownHostLoadKinds(dismissals, 'host-a', overloaded(9_000), now)).toEqual(['cpu'])
  })

  test('a hide covers one host and one cause', () => {
    const load: HostLoad = { severeSince: { cpu: 1_000 }, diskAvailableBytes: null }
    const dismissals = hideHostLoad([], [shown('host-a', load)], 'untilClear', now)
    expect(shownHostLoadKinds(dismissals, 'host-b', load, now)).toEqual(['cpu'])
    const worse: HostLoad = { severeSince: { cpu: 1_000, memory: 2_000 }, diskAvailableBytes: null }
    expect(shownHostLoadKinds(dismissals, 'host-a', worse, now)).toEqual(['memory'])
  })

  test('"for 1 hour" ends after an hour, and outlasts a new episode meanwhile', () => {
    const dismissals = hideHostLoad([], [shown('host-a', overloaded(1_000))], 'hour', now)
    expect(shownHostLoadKinds(dismissals, 'host-a', overloaded(5_000), now + HOUR - 1)).toEqual([])
    expect(shownHostLoadKinds(dismissals, 'host-a', overloaded(5_000), now + HOUR)).toEqual(['cpu'])
  })

  test('"until tomorrow" ends at 9:00 the next local day', () => {
    const until = tomorrowMorning(now)
    expect(new Date(until)).toEqual(new Date(2026, 10, 30, 9, 0))
    const dismissals = hideHostLoad([], [shown('host-a', overloaded(1_000))], 'tomorrow', now)
    expect(shownHostLoadKinds(dismissals, 'host-a', overloaded(1_000), until - 1)).toEqual([])
    expect(shownHostLoadKinds(dismissals, 'host-a', overloaded(1_000), until)).toEqual(['cpu'])
  })

  test('a new hide replaces the old one and expired hides are dropped', () => {
    const load = overloaded(1_000)
    const hourly = hideHostLoad([], [shown('host-a', load)], 'hour', now)
    const other = hideHostLoad(hourly, [shown('host-b', load)], 'hour', now)
    const later = hideHostLoad(other, [shown('host-b', load)], 'untilClear', now + 2 * HOUR)
    expect(later).toEqual([{ hostId: 'host-b', kind: 'cpu', since: 1_000, until: null }])
  })

  test('the next expiry is the earliest pending timed hide', () => {
    const load = overloaded(1_000)
    const dismissals = [
      ...hideHostLoad([], [shown('host-a', load)], 'tomorrow', now),
      ...hideHostLoad([], [shown('host-b', load)], 'hour', now),
      ...hideHostLoad([], [shown('host-c', load)], 'untilClear', now),
    ]
    expect(nextHostLoadDismissalExpiry(dismissals, now)).toBe(now + HOUR)
    expect(nextHostLoadDismissalExpiry(dismissals, now + HOUR)).toBe(tomorrowMorning(now))
  })

  test('saved dismissals this client cannot read are dropped one by one', () => {
    const good = { hostId: 'host-a', kind: 'cpu', since: 1, until: null }
    expect(readHostLoadDismissals([good, { hostId: 'host-a', kind: 'gpu', since: 1, until: null }, 'junk'])).toEqual([good])
    expect(readHostLoadDismissals({ not: 'a list' })).toEqual([])
  })

  test('the notice names the host only when the person has several, and leads with the most actionable cause', () => {
    const load: HostLoad = { severeSince: { cpu: 1, disk: 2 }, diskAvailableBytes: 3 * 1024 ** 3 }
    expect(hostLoadNotice(load, ['disk', 'cpu'], 'Studio')?.title).toBe('Studio is almost out of disk space')
    expect(hostLoadNotice(load, ['cpu'], null)?.title).toBe('Machine overloaded')
    expect(hostLoadNotice(load, ['disk'], null)?.description).toContain('3.0 GB left')
    expect(hostLoadNotice(load, [], null)).toBeNull()
  })
})
