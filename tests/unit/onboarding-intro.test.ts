import { describe, expect, test } from 'bun:test'
import { arcFinishFrom, loadingPlacement, turnOf } from '@solus/workspace-ui/components/onboarding/lib/intro-sequence'
import { arcClipPolygon, BOOT_SPLASH_MARK, BOOT_SPLASH_STYLE, LOADING_ARCS, type LoadingArc } from '@solus/workspace-ui/lib/boot-splash'

// The Draw intro starts as the loading screen and flows from it into the lockup
// (docs/plans/one-page-onboarding.md decision 8). A cut at the handover reads as
// a second, unrelated animation.

const rect = (left: number, top: number, size: number) => ({ left, top, width: size, height: size }) as DOMRectReadOnly

describe('the intro starts where the loading screen is', () => {
  test('the lockup mark is moved to the centre of the cover, at the loading size', () => {
    // WHY: the loading mark is centred and larger; the lockup puts the mark left
    // of "Solus" and above the line. The first frame must match the loading screen.
    const cover = rect(0, 0, 1000)
    const mark = rect(300, 420, 56)
    expect(loadingPlacement(mark, cover, 84)).toBe('translate3d(172px, 52px, 0) scale(1.5)')
  })
})

describe('each arc finishes from where its cycle is', () => {
  test('an arc with stroke on screen goes on from its own turn; a whole one needs nothing', () => {
    expect(arcFinishFrom(-40, 90, 1)).toEqual({ transform: 'rotate(-40deg)', opacity: '1' })
    // An arc that erases draws back to whole.
    expect(arcFinishFrom(45, 90, 1)).toEqual({ transform: 'rotate(45deg)', opacity: '1' })
    expect(arcFinishFrom(0, 90, 1)).toBeNull()
  })

  test('an arc that is not on screen draws on from its start, with no jump to a stray part', () => {
    expect(arcFinishFrom(-90, 90, 0)).toEqual({ transform: 'rotate(-90deg)', opacity: '1' })
    expect(arcFinishFrom(89.1, 90, 0)).toEqual({ transform: 'rotate(-90deg)', opacity: '1' })
  })

  test('the turn is read from the computed matrix', () => {
    const quarter = Math.SQRT1_2
    expect(turnOf('none')).toBe(0)
    expect(turnOf(`matrix(${quarter}, ${quarter}, ${-quarter}, ${quarter}, 0, 0)`)).toBeCloseTo(45)
    expect(turnOf(`matrix(${quarter}, ${-quarter}, ${quarter}, ${quarter}, 0, 0)`)).toBeCloseTo(-45)
  })
})

// The loading mark draws with transform and opacity only, so the compositor runs
// it while the page loads on the main thread. Each arc turns along its own circle
// under a fixed clip; the clip must show the whole arc at rest and none of it
// when the arc is turned back by its sweep.
describe('the loading mark draws by turning each arc under its clip', () => {
  type Point = { x: number; y: number }
  const polygonOf = (clip: string): Point[] =>
    clip.slice('polygon('.length, -1).split(',').map((pair) => {
      const [x, y] = pair.trim().split(' ').map((value) => (Number.parseFloat(value) / 100) * 1024)
      return { x: x!, y: y! }
    })
  const inside = (polygon: Point[], p: Point) => {
    let isInside = false
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i]!, b = polygon[j]!
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) isInside = !isInside
    }
    return isInside
  }
  /** Points of the arc's stroke (its ring, 60 wide, and its round caps), turned by `turnDeg`. */
  const strokeOf = (arc: LoadingArc, turnDeg: number): Point[] => {
    const points: Point[] = []
    const at = (deg: number, radius: number) => ({ x: arc.center.x + radius * Math.cos((deg * Math.PI) / 180), y: arc.center.y + radius * Math.sin((deg * Math.PI) / 180) })
    for (let step = 0; step <= 40; step++) {
      const deg = arc.startDeg + turnDeg + (arc.sweepDeg * step) / 40
      for (const radius of [272, 300, 328]) points.push(at(deg, radius))
    }
    for (const endDeg of [arc.startDeg + turnDeg, arc.startDeg + arc.sweepDeg + turnDeg]) {
      const end = at(endDeg, 300)
      for (let step = 0; step < 16; step++) {
        const angle = (step / 16) * 2 * Math.PI
        points.push({ x: end.x + 28 * Math.cos(angle), y: end.y + 28 * Math.sin(angle) })
      }
    }
    return points
  }

  test('the arcs are the arcs of the plain mark', () => {
    for (const arc of LOADING_ARCS) expect(BOOT_SPLASH_MARK).toContain(`d="${arc.d}"`)
    expect(LOADING_ARCS).toHaveLength(3)
  })

  for (const [index, arc] of LOADING_ARCS.entries()) {
    test(`arc ${index + 1}: whole at rest, hidden when turned back`, () => {
      const clip = polygonOf(arcClipPolygon(arc))
      expect(strokeOf(arc, 0).filter((p) => !inside(clip, p))).toEqual([])
      // Turned back by its sweep and its cap, nothing of it is in view.
      expect(strokeOf(arc, -arc.sweepDeg - 12).filter((p) => inside(clip, p))).toEqual([])
      // Erased the same way, past the end.
      expect(strokeOf(arc, arc.sweepDeg + 12).filter((p) => inside(clip, p))).toEqual([])
    })
  }

  test('the cycle animates only transform and opacity', () => {
    const keyframes = BOOT_SPLASH_STYLE.slice(BOOT_SPLASH_STYLE.indexOf('@keyframes'))
    const properties = new Set([...keyframes.matchAll(/[{;]([a-z-]+):/g)].map((match) => match[1]))
    expect([...properties].sort()).toEqual(['opacity', 'transform'])
  })
})
