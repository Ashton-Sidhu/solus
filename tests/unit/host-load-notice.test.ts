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
const overloaded = (since: number): HostLoad => ({ severeSince: { cpu: since }, diskAvailableBytes: null, readings: {} })
const shown = (hostId: string, load: HostLoad) => ({ hostId, load, kinds: shownHostLoadKinds([], hostId, load, now) })

describe('machine load dismissals', () => {
  test('"until it clears" hides this episode; the problem returning shows it again', () => {
    const first = overloaded(1_000)
    const dismissals = hideHostLoad([], [shown('host-a', first)], 'untilClear', now)
    expect(shownHostLoadKinds(dismissals, 'host-a', first, now + 10 * HOUR)).toEqual([])
    expect(shownHostLoadKinds(dismissals, 'host-a', overloaded(9_000), now)).toEqual(['cpu'])
  })

  test('a hide covers one host and one cause', () => {
    const load: HostLoad = { severeSince: { cpu: 1_000 }, diskAvailableBytes: null, readings: {} }
    const dismissals = hideHostLoad([], [shown('host-a', load)], 'untilClear', now)
    expect(shownHostLoadKinds(dismissals, 'host-b', load, now)).toEqual(['cpu'])
    const worse: HostLoad = { severeSince: { cpu: 1_000, memory: 2_000 }, diskAvailableBytes: null, readings: {} }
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

  test('the notice names the affected host and leads with the most actionable cause', () => {
    const load: HostLoad = { severeSince: { cpu: 1, disk: 2 }, diskAvailableBytes: 3 * 1024 ** 3, readings: {} }
    expect(hostLoadNotice(load, ['disk', 'cpu'], 'Studio')?.title).toBe('Studio is almost out of disk space')
    expect(hostLoadNotice(load, ['cpu'], 'Workshop')?.title).toBe('Workshop is overloaded')
    expect(hostLoadNotice(load, ['disk'], 'Studio')?.description).toContain('3.0 GB left')
    expect(hostLoadNotice(load, [], 'Studio')).toBeNull()
  })

  test('the notice shows the readings behind each cause, with the main number beside the title', () => {
    const GiB = 1024 ** 3
    const load: HostLoad = {
      severeSince: { memory: 1, disk: 2 },
      diskAvailableBytes: 3 * GiB,
      readings: {
        memory: { availableBytes: 1 * GiB, totalBytes: 32 * GiB, stalledPercent: null, pressureLevel: 4 },
        disk: { availableBytes: 3 * GiB, totalBytes: 500 * GiB, warnBelowBytes: 5 * GiB },
      },
    }
    const notice = hostLoadNotice(load, ['memory', 'disk'], 'Studio')!
    expect(notice.headline).toBe('97%')
    expect(notice.metrics.map(({ label, value }) => [label, value])).toEqual([
      ['Memory in use', '31 GB of 32 GB · 97%'],
      ['Memory pressure', 'Critical'],
      ['Disk free', '3.0 GB of 500 GB'],
    ])
    // The bar marks where the disk becomes severe, and the text does not repeat the free space.
    expect(notice.metrics[2]!.limit).toBeCloseTo(0.99)
    expect(notice.description).not.toContain('3.0 GB')
  })

  test('a CPU without PSI shows its load average against the limit', () => {
    const load: HostLoad = {
      severeSince: { cpu: 1 },
      diskAvailableBytes: null,
      readings: { cpu: { utilization: 1, cpuCount: 16, waitingPercent: null, loadPerCpu: 4.5 } },
    }
    const notice = hostLoadNotice(load, ['cpu'], 'Workshop')!
    expect(notice.headline).toBe('100%')
    expect(notice.metrics.map(({ label, value, fill, limit }) => [label, value, fill, limit])).toEqual([
      ['Load per CPU', '4.5', 0.75, 0.5],
      ['CPU in use', '100% · 16 CPUs', 1, null],
    ])
  })

  test('a disk with no full reading still names its free space', () => {
    const load: HostLoad = { severeSince: { disk: 1 }, diskAvailableBytes: 3 * 1024 ** 3, readings: {} }
    const notice = hostLoadNotice(load, ['disk'], 'Studio')!
    expect(notice.metrics).toEqual([])
    expect(notice.headline).toBe('3.0 GB')
    expect(notice.description).toContain('3.0 GB left')
  })
})
