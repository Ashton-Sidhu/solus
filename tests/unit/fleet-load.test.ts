import { describe, expect, test } from 'bun:test'
import { fleetMachine, loadPoints, type FleetMachineInput } from '@solus/workspace-ui/components/fleet/lib/fleet-model'
import { loadGroups } from '@solus/workspace-ui/components/fleet/lib/fleet-load'

// WHY: With many hosts, most sit at low load in the same corner of the plot. Their
// dots and names covered each other, so no host could be read or clicked. The plot
// must show hosts that would overlap as one counted mark that still reaches each
// host, and must never paint a name over another mark or name.

const base: FleetMachineInput = {
  serverId: 'h1',
  label: 'studio-mini',
  isThisDevice: false,
  isCloud: false,
  hasManagedCompute: false,
  principal: 'local-owner',
  readiness: 'ready',
  routeKind: 'lan',
  sessions: 0,
  load: { cpu: 20, memory: 40, latencyMs: 4 },
  hasUpdate: false,
}

function host(serverId: string, cpu: number, memory: number, sessions = 0) {
  return fleetMachine({ ...base, serverId, label: serverId, sessions, load: { cpu, memory, latencyMs: 4 } })
}

const WIDTH = 1000
const HEIGHT = 224

describe('the marks of the load plot', () => {
  test('hosts whose dots would overlap are one group that keeps every host, the busiest first', () => {
    const points = loadPoints([host('quiet', 1, 8), host('busier', 2, 9, 2), host('far', 60, 50)])
    const groups = loadGroups(points, WIDTH, HEIGHT)

    expect(groups.map((group) => group.points.map((point) => point.machine.serverId))).toEqual([['far'], ['busier', 'quiet']])
    const pair = groups[1]!
    expect(pair.key).toBe('busier')
    expect(pair.hasSessions).toBe(true)
    expect(pair.label).toBe('2 hosts · CPU 1–2% · memory 8–9% · 2 sessions')
  })

  test('no two marks touch, even where groups of many hosts sit side by side', () => {
    const crowd = Array.from({ length: 200 }, (_, index) => host(`h${index}`, (index * 7) % 9, 5 + ((index * 5) % 9), index % 3))
    const groups = loadGroups(loadPoints(crowd), 736, HEIGHT)
    expect(groups.reduce((sum, group) => sum + group.points.length, 0)).toBe(200)
    const at = (group: (typeof groups)[number]) => ({ x: (group.cpu / 100) * 736, y: (1 - group.memory / 100) * HEIGHT })
    for (const [index, group] of groups.entries()) {
      for (const other of groups.slice(index + 1)) {
        const [a, b] = [at(group), at(other)]
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(group.radius + other.radius + 2)
      }
    }
  })

  test('the same hosts separate when the plot is wide enough to draw them apart', () => {
    const points = loadPoints([host('a', 1, 8), host('b', 2, 8)])
    expect(loadGroups(points, 400, HEIGHT)).toHaveLength(1)
    expect(loadGroups(points, 2000, HEIGHT)).toHaveLength(2)
  })

  test('a name that would cover another name or mark moves to the other side, or is left out', () => {
    // Two hosts on one row, far enough apart to be separate marks, too close for a name between them.
    const nameOf = (groups: ReturnType<typeof loadGroups>, key: string) => groups.find((group) => group.key === key)!.name
    const pair = loadGroups(loadPoints([host('west', 50, 50), host('east', 52, 50)]), WIDTH, HEIGHT)
    expect(nameOf(pair, 'east')).toEqual({ text: 'east', side: 'right' })
    expect(nameOf(pair, 'west')).toEqual({ text: 'west', side: 'left' })

    const row = loadGroups(loadPoints([host('west', 50, 50), host('middle', 52, 50), host('east', 54, 50)]), WIDTH, HEIGHT)
    expect(nameOf(row, 'east')?.side).toBe('right')
    expect(nameOf(row, 'west')?.side).toBe('left')
    expect(nameOf(row, 'middle')).toBeNull()
  })

  test('a group is named by its busiest host and how many more it holds', () => {
    const points = loadPoints([host('cloud-1', 31, 32, 1), host('cloud-2', 30, 31), host('cloud-3', 31, 30)])
    expect(loadGroups(points, WIDTH, HEIGHT)[0]!.name?.text).toBe('cloud-1 +2')
  })

  test('an unmeasured plot, such as a hidden tab, has no marks', () => {
    expect(loadGroups(loadPoints([host('a', 10, 10)]), 0, 0)).toEqual([])
  })
})
