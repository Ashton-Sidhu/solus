import type { BrowserViewport } from '@solus/contracts/browser-types'


export interface SurfaceRect {
  left: number
  top: number
  width: number
  height: number
}

export interface ViewportPoint {
  x: number
  y: number
}

export interface ViewportRect {
  x: number
  y: number
  width: number
  height: number
}

export interface RegionBrowserUpdate {
  rect: ViewportRect | null
  commit: boolean
}

export class RegionBrowserSender {
  #pending: RegionBrowserUpdate | undefined
  #running: Promise<void> | null = null
  readonly #send: (update: RegionBrowserUpdate) => Promise<void>

  constructor(send: (update: RegionBrowserUpdate) => Promise<void>) {
    this.#send = send
  }

  browser(rect: ViewportRect): Promise<void> {
    return this.#enqueue({ rect, commit: false })
  }

  commit(rect: ViewportRect): Promise<void> {
    return this.#enqueue({ rect, commit: true })
  }

  clear(): Promise<void> {
    return this.#enqueue({ rect: null, commit: false })
  }

  #enqueue(update: RegionBrowserUpdate): Promise<void> {
    if (!this.#pending?.commit || update.commit) this.#pending = update
    this.#running ??= this.#drain()
    return this.#running
  }

  async #drain(): Promise<void> {
    while (this.#pending) {
      const update = this.#pending
      this.#pending = undefined
      try {
        await this.#send(update)
      } catch {
      }
    }
    this.#running = null
  }
}

export function pointToViewport(
  clientX: number,
  clientY: number,
  rect: SurfaceRect,
  viewport: Pick<BrowserViewport, 'width' | 'height'>,
): ViewportPoint {
  const fractionX = rect.width > 0 ? (clientX - rect.left) / rect.width : 0
  const fractionY = rect.height > 0 ? (clientY - rect.top) / rect.height : 0
  return {
    x: Math.round(clamp01(fractionX) * viewport.width),
    y: Math.round(clamp01(fractionY) * viewport.height),
  }
}

export function keepsStrokePoint(last: ViewportPoint, next: ViewportPoint): boolean {
  return Math.abs(next.x - last.x) + Math.abs(next.y - last.y) >= 3
}

export function rectFromDrag(from: ViewportPoint, to: ViewportPoint): ViewportRect {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  }
}

export function isPrintableKey(key: string): boolean {
  return key.length === 1
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}
