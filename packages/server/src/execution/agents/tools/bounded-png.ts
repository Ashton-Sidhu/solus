import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { pngPixelSize } from '../../../docs/png'

const RESIZE_TIMEOUT_MS = 30_000
const require = createRequire(import.meta.url)

const resizeWorkerSource = `
  const { parentPort, workerData } = require('node:worker_threads')
  const { PNG } = require(workerData.codecPath)

  function averageInto(source, target) {
    const xRatio = source.width / target.width
    const yRatio = source.height / target.height
    for (let y = 0; y < target.height; y++) {
      const top = Math.floor(y * yRatio)
      const bottom = Math.max(top + 1, Math.min(source.height, Math.floor((y + 1) * yRatio)))
      for (let x = 0; x < target.width; x++) {
        const left = Math.floor(x * xRatio)
        const right = Math.max(left + 1, Math.min(source.width, Math.floor((x + 1) * xRatio)))
        let red = 0
        let green = 0
        let blue = 0
        let alpha = 0
        for (let sourceY = top; sourceY < bottom; sourceY++) {
          let offset = (sourceY * source.width + left) * 4
          for (let sourceX = left; sourceX < right; sourceX++) {
            red += source.data[offset]
            green += source.data[offset + 1]
            blue += source.data[offset + 2]
            alpha += source.data[offset + 3]
            offset += 4
          }
        }
        const count = (bottom - top) * (right - left)
        const out = (y * target.width + x) * 4
        target.data[out] = Math.round(red / count)
        target.data[out + 1] = Math.round(green / count)
        target.data[out + 2] = Math.round(blue / count)
        target.data[out + 3] = Math.round(alpha / count)
      }
    }
  }

  const source = PNG.sync.read(Buffer.from(workerData.png))
  const scale = workerData.maxEdge / Math.max(source.width, source.height)
  const target = new PNG({
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  })
  averageInto(source, target)
  parentPort.postMessage(new Uint8Array(PNG.sync.write(target)))
`

export async function downscalePng(png: Buffer, maxEdge: number): Promise<Buffer> {
  const size = pngPixelSize(png)
  if (!size || Math.max(size.width, size.height) <= maxEdge) return png
  const worker = new Worker(resizeWorkerSource, {
    eval: true,
    workerData: { png, maxEdge, codecPath: require.resolve('pngjs') },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      worker.once('message', (resized: Uint8Array) => resolve(Buffer.from(resized.buffer, resized.byteOffset, resized.byteLength)))
      worker.once('error', reject)
      worker.once('exit', () => reject(new Error('The image resize stopped before it finished.')))
      timer = setTimeout(() => reject(new Error('The image resize took too long.')), RESIZE_TIMEOUT_MS)
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}
