import { expect, test } from 'bun:test'
import { drawerFrame, layoutThreads } from '@solus/workspace-ui/components/comments/lib/rail-layout'

test('a card the margin cannot fit is hidden and counted at its edge, not sliced by it', () => {
  // A short document whose threads all anchor near the top: the margin is not
  // tall enough for all of them. The ones that do not fit were packed on past
  // the bottom of the canvas, where the last was left half-drawn and the rest
  // ran off the end of the page with nothing to say they were there.
  const viewport = { top: 0, bottom: 700 }
  const crowded = Array.from({ length: 7 }, (_, index) => ({
    id: `thread-${index}`,
    anchorTop: 20 * index,
    height: 180,
  }))

  const layout = layoutThreads(crowded, { viewport })

  expect(layout.hidden.has('thread-0')).toBe(false)
  expect(layout.hidden.has('thread-6')).toBe(true)
  // Every hidden card is one the edge counter accounts for, and the counter
  // carries the nearest of them so pressing it goes somewhere.
  expect(layout.below).toBe(layout.hidden.size)
  expect(layout.nearestBelowId).toBe([...layout.hidden][0])

  // And it goes somewhere useful: the thread it opens wins its own line, so the
  // card the reader asked for is the one that comes back into view.
  const opened = layoutThreads(crowded, { viewport, focusedId: layout.nearestBelowId })
  expect(opened.hidden.has(layout.nearestBelowId!)).toBe(false)
})

test('the folded surface is a drawer on the reading pane, never a sheet over the foot of the window', () => {
  // WHY: folded, the threads used to open as a sheet across the bottom of the
  // pane, covering the text they annotate. The drawer keeps to the margin's
  // side, is sized to the pane rather than the window, and takes the whole
  // pane only once the pane is phone-width and a strip of text beside it
  // would be unreadable anyway.
  const split = drawerFrame({ left: 400, top: 40, width: 700, height: 900 })
  expect(split).toEqual({ left: 780, top: 40, width: 320, height: 900 })
  const phone = drawerFrame({ left: 0, top: 48, width: 390, height: 800 })
  expect(phone).toEqual({ left: 0, top: 48, width: 390, height: 800 })
})
