import { describe, expect, test } from 'bun:test'
import type { HostLoad } from '@solus/contracts/host-resources'
import { EPISODE_GAP_MS, HostLoadWatch, nextSevereKinds, psiValue, type HostLoadSample } from '../../packages/server/src/host/host-load'

// docs/host-load-warnings.md: the host says when each severe cause began, so a
// client's "hide until it clears" ends when the problem does.

const GiB = 1024 ** 3
const calm: HostLoadSample = { memoryFull: 0, darwinMemoryLevel: null, cpuSome: 1, loadPerCpu: 0.2, diskAvailableBytes: 200 * GiB, diskTotalBytes: 500 * GiB }
const overloaded: HostLoadSample = { ...calm, cpuSome: 80 }

function harness() {
  const clock = { now: 1_000_000 }
  let sample = calm
  let tick: (() => void) | null = null
  const published: Array<{ clientIds: string[]; load: HostLoad }> = []
  const watch = new HostLoadWatch({
    sample: async () => sample,
    publish: (clientIds, load) => published.push({ clientIds, load }),
    now: () => clock.now,
    every: (callback) => {
      tick = callback
      return () => { tick = null }
    },
  })
  const step = async (next: HostLoadSample, ms = 5_000) => {
    sample = next
    clock.now += ms
    tick?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { watch, clock, published, step, sampling: () => tick !== null, setSample: (next: HostLoadSample) => { sample = next } }
}

describe('host load grading', () => {
  test('a busy machine is not stalling; a long CPU wait is', () => {
    expect(nextSevereKinds(new Set(), { ...calm, cpuSome: 40 }).has('cpu')).toBe(false)
    expect(nextSevereKinds(new Set(), overloaded).has('cpu')).toBe(true)
  })

  test('a severe cause leaves only well below where it entered, so the warning does not flicker', () => {
    expect(nextSevereKinds(new Set(['cpu']), { ...calm, cpuSome: 30 }).has('cpu')).toBe(true)
    expect(nextSevereKinds(new Set(['cpu']), { ...calm, cpuSome: 20 }).has('cpu')).toBe(false)
  })

  test('a failed read keeps the cause: it is no evidence that the problem ended', () => {
    const unreadable: HostLoadSample = { memoryFull: null, darwinMemoryLevel: null, cpuSome: null, loadPerCpu: null, diskAvailableBytes: null, diskTotalBytes: null }
    expect([...nextSevereKinds(new Set(['cpu', 'disk']), unreadable)]).toEqual(['cpu', 'disk'])
  })

  test('the load average stands in where the machine has no PSI', () => {
    expect(nextSevereKinds(new Set(), { ...calm, cpuSome: null, loadPerCpu: 4 }).has('cpu')).toBe(true)
  })

  test('macOS critical memory pressure and a nearly full disk are severe', () => {
    const next = nextSevereKinds(new Set(), { ...calm, darwinMemoryLevel: 4, memoryFull: null, diskAvailableBytes: 2 * GiB })
    expect([...next].sort()).toEqual(['disk', 'memory'])
  })

  test('reads a PSI line', () => {
    const text = 'some avg10=1.50 avg60=62.10 avg300=3.00 total=1\nfull avg10=12.00 avg60=0.00 avg300=0.00 total=2\n'
    expect(psiValue(text, 'some', 'avg60')).toBe(62.1)
    expect(psiValue(text, 'full', 'avg10')).toBe(12)
    expect(psiValue('', 'full', 'avg10')).toBeNull()
  })
})

describe('HostLoadWatch', () => {
  test('one episode keeps its start while the cause stays severe', async () => {
    const h = harness()
    h.setSample(overloaded)
    const first = await h.watch.watch('client-a')
    const since = first.severeSince.cpu
    expect(since).toBe(h.clock.now)
    await h.step(overloaded)
    await h.step(overloaded)
    expect(h.published.at(-1)?.load.severeSince.cpu).toBe(since)
  })

  test('a cause that clears and returns starts a new episode, and watchers hear each change', async () => {
    const h = harness()
    h.setSample(overloaded)
    const since = (await h.watch.watch('client-a')).severeSince.cpu
    await h.step(calm)
    expect(h.published.at(-1)).toEqual({ clientIds: ['client-a'], load: { severeSince: {}, diskAvailableBytes: null } })
    await h.step(overloaded)
    expect(h.published.at(-1)?.load.severeSince.cpu).toBe(h.clock.now)
    expect(h.published.at(-1)?.load.severeSince.cpu).not.toBe(since)
  })

  test('an unchanged load sends nothing', async () => {
    const h = harness()
    await h.watch.watch('client-a')
    const sent = h.published.length
    await h.step(calm)
    await h.step(calm)
    expect(h.published.length).toBe(sent)
  })

  test('with no watcher it samples nothing; a span nobody watched starts a new episode', async () => {
    const h = harness()
    h.setSample(overloaded)
    const since = (await h.watch.watch('client-a')).severeSince.cpu
    h.watch.unwatch('client-a')
    expect(h.sampling()).toBe(false)
    h.clock.now += EPISODE_GAP_MS + 1
    const again = await h.watch.watch('client-b')
    expect(again.severeSince.cpu).toBe(h.clock.now)
    expect(again.severeSince.cpu).not.toBe(since)
  })

  test('a quick reconnect keeps the episode', async () => {
    const h = harness()
    h.setSample(overloaded)
    const since = (await h.watch.watch('client-a')).severeSince.cpu
    h.watch.unwatch('client-a')
    h.clock.now += 5_000
    expect((await h.watch.watch('client-a')).severeSince.cpu).toBe(since)
  })

  test('the disk space it reports is coarse, so a filling disk does not push every sample', async () => {
    const h = harness()
    h.setSample({ ...calm, diskAvailableBytes: 2 * GiB + 12_345 })
    const load = await h.watch.watch('client-a')
    expect(load.severeSince.disk).toBeDefined()
    expect(load.diskAvailableBytes).toBeGreaterThanOrEqual(2 * GiB + 12_345)
    expect(load.diskAvailableBytes! % (2 ** 27)).toBe(0)
  })
})
