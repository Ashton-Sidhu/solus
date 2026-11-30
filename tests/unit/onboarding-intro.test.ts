import { describe, expect, test } from 'bun:test'
import { arcFinishFrom, loadingPlacement } from '@solus/workspace-ui/components/onboarding/lib/intro-sequence'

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
  test('an arc with stroke on screen goes on from its own offset; a whole one needs nothing', () => {
    expect(arcFinishFrom(0.4, 1)).toEqual({ strokeDashoffset: '0.4', opacity: '1' })
    // An arc that erases draws back to whole.
    expect(arcFinishFrom(-0.5, 1)).toEqual({ strokeDashoffset: '-0.5', opacity: '1' })
    expect(arcFinishFrom(0, 1)).toBeNull()
  })

  test('an arc that is not on screen draws on from its start, with no jump to a stray part', () => {
    expect(arcFinishFrom(1, 0)).toEqual({ strokeDashoffset: '1', opacity: '1' })
    expect(arcFinishFrom(-0.99, 0)).toEqual({ strokeDashoffset: '1', opacity: '1' })
  })
})
