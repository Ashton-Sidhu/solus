import { expect, test } from 'bun:test'
import { drawingCanvasSize, labelInputPlacement } from '../../packages/workspace-ui/src/components/input/lib/draft-image-drawing'

const image = { left: 100, top: 50, width: 400, height: 300 } as DOMRect

/** The label is typed where the person clicked: the caret starts at the click, centered on it. */
test('the label input opens with its caret at the click', () => {
  expect(labelInputPlacement(image, 260, 170)).toEqual({ left: 150, top: 105, maxWidth: 250 })
})

/** A click near an edge keeps the whole tag on the image, so it is not cut off,
 * and the input keeps room to type a short label. */
test('the label input stays inside the image near an edge', () => {
  expect(labelInputPlacement(image, 100, 50)).toEqual({ left: 0, top: 0, maxWidth: 400 })
  expect(labelInputPlacement(image, 500, 350)).toEqual({ left: 280, top: 270, maxWidth: 120 })
})

/**
 * Marks are drawn at least as sharp as the screen shows the image. A small screenshot shown
 * large on a Retina screen once had soft, blurry labels because the canvas had the image's size.
 */
test('the drawing canvas is as sharp as the image on screen', () => {
  const window = globalThis as { window?: { devicePixelRatio: number } }
  window.window = { devicePixelRatio: 2 }
  try {
    const shown = (clientWidth: number) => ({ clientWidth }) as HTMLImageElement
    expect(drawingCanvasSize(shown(600), { width: 400, height: 100 })).toEqual({ width: 1200, height: 300 })
    expect(drawingCanvasSize(shown(600), { width: 2400, height: 600 })).toEqual({ width: 2400, height: 600 })
  } finally {
    delete window.window
  }
})
