import type { BrowserFrameCaps } from '@solus/contracts/browser-types'

export class FramePainter {
  private readonly ctx: CanvasRenderingContext2D | null
  private lastPaintedSeq = 0
  private disposed = false

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')
  }

  async paint(seq: number, data: ArrayBuffer): Promise<void> {
    if (this.disposed || seq <= this.lastPaintedSeq) return
    const bitmap = await decodeFrame(data)
    if (!bitmap) return
    if (this.disposed || seq <= this.lastPaintedSeq || !this.ctx) {
      bitmap.close()
      return
    }
    this.lastPaintedSeq = seq
    this.draw(bitmap)
    bitmap.close()
  }

  async restore(data: ArrayBuffer): Promise<void> {
    if (this.disposed) return
    const paintedBeforeRestore = this.lastPaintedSeq
    const bitmap = await decodeFrame(data)
    if (!bitmap) return
    if (this.disposed || this.lastPaintedSeq !== paintedBeforeRestore || !this.ctx) {
      bitmap.close()
      return
    }
    this.draw(bitmap)
    bitmap.close()
  }

  private draw(bitmap: ImageBitmap): void {
    if (!this.ctx) return
    if (this.canvas.width !== bitmap.width || this.canvas.height !== bitmap.height) {
      this.canvas.width = bitmap.width
      this.canvas.height = bitmap.height
    }
    this.ctx.drawImage(bitmap, 0, 0)
  }

  dispose(): void {
    this.disposed = true
  }
}

async function decodeFrame(data: ArrayBuffer): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(new Blob([data], { type: 'image/jpeg' }))
  } catch {
    return null
  }
}

export function paneFrameCaps(cssWidth: number, cssHeight: number, pixelRatio: number): BrowserFrameCaps | null {
  if (cssWidth < 1 || cssHeight < 1) return null
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1
  return { maxWidth: Math.ceil(cssWidth * ratio), maxHeight: Math.ceil(cssHeight * ratio) }
}
