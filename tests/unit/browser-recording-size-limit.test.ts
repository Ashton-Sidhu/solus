import { expect, test } from 'bun:test'
import { createContext, runInContext } from 'node:vm'
import { MAX_VIDEO_UPLOAD_BYTES } from '@solus/contracts/media-types'
import { openScriptEncoder, type EncoderPageValue } from '@solus/server/browser/recording-encoder-script'

function box(type: string, size: number): Buffer {
  const bytes = Buffer.alloc(size)
  bytes.writeUInt32BE(size)
  bytes.write(type, 4)
  return bytes
}

function encoderPage(finalChunk?: Buffer) {
  class MediaRecorder {
    static isTypeSupported() { return true }
    state = 'recording'
    ondataavailable?: (event: { data: Blob }) => void
    onstop?: () => void
    start() {}
    stop() {
      this.state = 'inactive'
      queueMicrotask(() => {
        if (finalChunk) this.ondataavailable?.({ data: new Blob([finalChunk]) })
        this.onstop?.()
      })
    }
  }
  let recorder: MediaRecorder | undefined
  const page = createContext({
    MediaRecorder: class extends MediaRecorder {
      constructor() { super(); recorder = this }
    },
    Blob,
    btoa,
    window: {},
    document: {
      createElement: () => ({
        getContext: () => ({ fillRect() {} }),
        captureStream: () => ({ getTracks: () => [] }),
      }),
      body: { appendChild() {} },
    },
  })
  return {
    evaluate: async (expression: string): Promise<EncoderPageValue> => runInContext(expression, page),
    data: (bytes: Buffer) => recorder!.ondataavailable?.({ data: new Blob([bytes]) }),
  }
}

test('retains the bounded MP4 prefix when a timeslice straddles the 50 MiB cap', async () => {
  const page = encoderPage()
  const encoder = await openScriptEncoder(page.evaluate, { width: 320, height: 240 }, async () => {})
  const init = Buffer.concat([box('ftyp', 8), box('moov', 8)])
  const firstMedia = box('mdat', MAX_VIDEO_UPLOAD_BYTES - init.length - 8 - 32)
  // A timeslice ends inside the first mdat. The next one completes it, then
  // overruns with a later fragment. The boundary is a box, not a timeslice.
  page.data(Buffer.concat([init, box('moof', 8), firstMedia.subarray(0, firstMedia.length - 16)]))
  page.data(Buffer.concat([firstMedia.subarray(firstMedia.length - 16), box('moof', 8), box('mdat', 64)]))
  const { bytes, sizeLimited } = await encoder.finish()

  expect(sizeLimited).toBe(true)
  expect(bytes.byteLength).toBe(MAX_VIDEO_UPLOAD_BYTES - 32)
  expect(Buffer.from(bytes.subarray(4, 8)).toString()).toBe('ftyp')
  expect(Buffer.from(bytes.subarray(28, 32)).toString()).toBe('mdat')
})

test('keeps the complete output when a manual stop lands exactly at the cap', async () => {
  const page = encoderPage()
  const encoder = await openScriptEncoder(page.evaluate, { width: 320, height: 240 }, async () => {}, 32)
  page.data(Buffer.concat([box('ftyp', 8), box('moov', 8), box('moof', 8), box('mdat', 8)]))
  const { bytes, sizeLimited } = await encoder.finish()
  expect(sizeLimited).toBe(false)
  expect(bytes.byteLength).toBe(32)
})

test('a final flush over the cap does not lose the earlier video', async () => {
  const page = encoderPage(Buffer.concat([box('moof', 8), box('mdat', 24)]))
  const encoder = await openScriptEncoder(page.evaluate, { width: 320, height: 240 }, async () => {}, 40)
  const captured = Buffer.concat([box('ftyp', 8), box('moov', 8), box('moof', 8), box('mdat', 8)])
  page.data(captured)

  const { bytes, sizeLimited } = await encoder.finish()
  expect(sizeLimited).toBe(true)
  expect(Buffer.from(bytes)).toEqual(captured)
})
