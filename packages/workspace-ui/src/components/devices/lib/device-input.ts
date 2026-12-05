import type { DeviceInput } from '@solus/contracts/device-types'


export interface ScreenPoint {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export function containedRect(element: Rect, frameWidth: number, frameHeight: number): Rect {
  if (frameWidth <= 0 || frameHeight <= 0 || element.width <= 0 || element.height <= 0) return { ...element, width: 0, height: 0 }
  const scale = Math.min(element.width / frameWidth, element.height / frameHeight)
  const width = frameWidth * scale
  const height = frameHeight * scale
  return { x: element.x + (element.width - width) / 2, y: element.y + (element.height - height) / 2, width, height }
}

export function normalizedPoint(clientX: number, clientY: number, picture: Rect): ScreenPoint | null {
  if (picture.width <= 0 || picture.height <= 0) return null
  const x = (clientX - picture.x) / picture.width
  const y = (clientY - picture.y) / picture.height
  if (x < 0 || x > 1 || y < 0 || y > 1) return null
  return { x, y }
}

export interface ScrollFraction {
  deltaX: number
  deltaY: number
}

export function clampedPoint(clientX: number, clientY: number, picture: Rect): ScreenPoint {
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  return {
    x: picture.width > 0 ? clamp((clientX - picture.x) / picture.width) : 0,
    y: picture.height > 0 ? clamp((clientY - picture.y) / picture.height) : 0,
  }
}

export function scrollDelta(deltaX: number, deltaY: number, deltaMode: number, picture: Rect): ScrollFraction {
  const clamp = (value: number) => Math.min(1, Math.max(-1, value))
  const unit = (size: number) => (deltaMode === 1 ? 16 : deltaMode === 2 ? size : 1)
  return {
    deltaX: picture.width > 0 ? clamp((deltaX * unit(picture.width)) / picture.width) : 0,
    deltaY: picture.height > 0 ? clamp((deltaY * unit(picture.height)) / picture.height) : 0,
  }
}

export class DeviceInputBatcher {
  private queue: DeviceInput[] = []
  private scheduled: (() => void) | null = null
  private sending: Promise<void> | null = null

  constructor(
    private readonly send: (inputs: DeviceInput[]) => Promise<void>,
    private readonly schedule: (flush: () => void) => void,
    private readonly onError: (cause: unknown) => void,
  ) {}

  push(input: DeviceInput): void {
    const last = this.queue.at(-1)
    const clamp = (value: number) => Math.min(1, Math.max(-1, value))
    if (input.kind === 'pointer' && input.phase === 'move' && last?.kind === 'pointer' && last.phase === 'move') {
      this.queue[this.queue.length - 1] = input
    } else if (input.kind === 'scroll' && last?.kind === 'scroll') {
      last.deltaX = clamp(last.deltaX + input.deltaX)
      last.deltaY = clamp(last.deltaY + input.deltaY)
    } else {
      this.queue.push(input)
    }
    if (input.kind === 'scroll') {
      if (!this.scheduled) {
        const flush = () => {
          if (this.scheduled !== flush) return
          this.scheduled = null
          this.flush()
        }
        this.scheduled = flush
        this.schedule(flush)
      }
      return
    }
    this.scheduled = null
    this.flush()
  }

  flush(): void {
    if (this.queue.length === 0 || this.sending) return
    const batch = this.queue.splice(0, 64)
    this.sending = Promise.resolve().then(() => this.send(batch)).catch(this.onError).then(() => {
      this.sending = null
      if (!this.scheduled) this.flush()
    })
  }

  async drained(): Promise<void> {
    do {
      this.scheduled = null
      this.flush()
      await this.sending
    } while (this.queue.length > 0 || this.sending)
  }
}

export function keyInput(event: { code: string; key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, phase: 'down' | 'up'): DeviceInput | null {
  if (event.code.length > 32 || event.key.length > 32) return null
  return { kind: 'key', phase, code: event.code, key: event.key, hasModifier: event.metaKey || event.ctrlKey || event.altKey }
}
