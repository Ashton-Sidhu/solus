import { z } from 'zod'
import type { BrowserFrameHeader } from '@solus/contracts/browser-types'


export type BrowserFrameListener = (header: BrowserFrameHeader, data: ArrayBuffer) => void

const headerSchema = z.object({ browserPageId: z.string().min(1), seq: z.number() })

type BrowserFrameBytes = ArrayBuffer | ArrayBufferView

export class BrowserFrameSubscriber {
  private readonly latestFrames = new Map<string, { header: BrowserFrameHeader; data: ArrayBuffer }>()
  private readonly listeners = new Map<string, Set<BrowserFrameListener>>()

  subscribe(browserPageId: string, listener: BrowserFrameListener): () => void {
    let listeners = this.listeners.get(browserPageId)
    if (!listeners) {
      listeners = new Set()
      this.listeners.set(browserPageId, listeners)
    }
    listeners.add(listener)
    const latest = this.latestFrames.get(browserPageId)
    if (latest) {
      try {
        listener(latest.header, latest.data)
      } catch (error) {
        console.error('[solus:browser] frame subscriber threw', error)
      }
    }
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) {
        this.listeners.delete(browserPageId)
        this.latestFrames.delete(browserPageId)
      }
    }
  }

  receive(header: z.input<typeof headerSchema>, data: BrowserFrameBytes): void {
    const parsed = headerSchema.safeParse(header)
    if (!parsed.success) return
    const buffer = toArrayBuffer(data)
    if (!buffer) return
    const listeners = this.listeners.get(parsed.data.browserPageId)
    if (!listeners) return
    this.latestFrames.set(parsed.data.browserPageId, { header: parsed.data, data: buffer })
    for (const listener of Array.from(listeners)) {
      try {
        listener(parsed.data, buffer)
      } catch (error) {
        console.error('[solus:browser] frame subscriber threw', error)
      }
    }
  }

  clear(): void {
    this.listeners.clear()
    this.latestFrames.clear()
  }
}

function toArrayBuffer(data: BrowserFrameBytes): ArrayBuffer | null {
  if (data instanceof ArrayBuffer) return data
  if (ArrayBuffer.isView(data)) {
    const copy = new Uint8Array(data.byteLength)
    copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    return copy.buffer
  }
  return null
}
