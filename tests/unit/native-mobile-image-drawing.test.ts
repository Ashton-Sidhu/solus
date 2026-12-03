import { expect, test } from 'bun:test'
import { runInNewContext } from 'node:vm'
import { draftImageCanvas } from '../../apps/mobile/src/lib/draftImageCanvas'

test('finger drags preview and save marks without a pointer event stream', () => {
  const image = { naturalWidth: 400, naturalHeight: 400, onload: () => {} }
  const messages: Array<{ kind: string; value?: string | boolean }> = []
  const ink: number[][] = []
  const previewInk: number[][] = []
  const context = (lines: number[][]) => ({
    beginPath() {},
    clearRect() {},
    drawImage() {},
    moveTo() {},
    lineTo: (x: number, y: number) => lines.push([x, y]),
    setTransform() {},
    stroke() {},
  })
  const preview = { getContext: () => context(previewInk) }
  const canvas = { nextElementSibling: preview, getContext: () => context(ink) }
  const surface = Object.assign(new EventTarget(), {
    clientWidth: 200,
    style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
    querySelector: (tag: string) => tag === 'img' ? image : canvas,
  })
  const window = {
    ontouchstart: null,
    editImage: (_command: string, _value?: string) => {},
    ReactNativeWebView: { postMessage: (message: string) => messages.push(JSON.parse(message)) },
  }
  runInNewContext(draftImageCanvas.split('<script>')[1]!.split('</script>')[0]!, {
    window,
    innerWidth: 200,
    innerHeight: 200,
    devicePixelRatio: 2,
    addEventListener() {},
    document: {
      querySelector: () => surface,
      createElement: () => ({
        getContext: () => context([]),
        toDataURL: () => 'data:image/png;base64,fixture',
      }),
    },
  })
  image.onload()
  function touch(type: string, identifier: number, x: number, y: number) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      changedTouches: [{ identifier, clientX: x, clientY: y }],
    })
    surface.dispatchEvent(event)
    return event
  }

  window.editImage('tool', 'draw')
  expect(touch('touchstart', 1, 20, 20).defaultPrevented).toBe(true)
  touch('touchmove', 2, 100, 100)
  expect(previewInk).toEqual([])
  touch('touchmove', 1, 30, 40)
  expect(previewInk).toContainEqual([60, 80])
  touch('touchcancel', 1, 30, 40)
  window.editImage('save')
  expect(messages.at(-1)).toEqual({ kind: 'unchanged' })

  touch('touchstart', 2, 10, 10)
  touch('touchmove', 2, 20, 25)
  touch('touchend', 2, 30, 35)
  expect(ink).toEqual([[40, 50], [60, 70]])
  window.editImage('save')
  expect(messages.at(-1)).toEqual({ kind: 'saved', value: 'fixture' })
  window.editImage('undo')

  window.editImage('tool', 'arrow')
  touch('touchstart', 3, 20, 20)
  touch('touchmove', 3, 30, 40)
  touch('touchend', 3, 60, 70)
  expect(ink).toContainEqual([120, 140])
  window.editImage('save')
  expect(messages.at(-1)).toEqual({ kind: 'saved', value: 'fixture' })
})
