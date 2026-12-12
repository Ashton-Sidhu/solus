
import { openWebSocket } from './web-socket'

export interface UpstreamSocket {
  send(data: string | Uint8Array): void
  close(): void
}

export interface UpstreamSocketHandlers {
  onOpen(): void
  onMessage(data: Uint8Array | string): void
  onClose(code: number, reason: string): void
}

export interface DeviceUpstream {
  readBody(url: string, signal: AbortSignal, onChunk: (chunk: Uint8Array) => void): Promise<void>
  openSocket(url: string, handlers: UpstreamSocketHandlers): UpstreamSocket
}

export const webUpstream: DeviceUpstream = {
  async readBody(url, signal, onChunk) {
    const response = await fetch(url, { signal })
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {})
      throw new Error(`stream ${response.status}`)
    }
    const reader = response.body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        onChunk(value)
      }
    } finally {
      reader.releaseLock()
    }
  },
  openSocket(url, handlers) {
    const socket = openWebSocket(url)
    socket.addEventListener('open', () => handlers.onOpen())
    socket.addEventListener('message', (event) => {
      if (event.data instanceof ArrayBuffer) handlers.onMessage(new Uint8Array(event.data))
      else handlers.onMessage(String(event.data))
    })
    socket.addEventListener('close', (event) => handlers.onClose(event.code, event.reason))
    socket.addEventListener('error', () => socket.close())
    return {
      send: (data) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(data)
      },
      close: () => socket.close(),
    }
  },
}

const MAX_JPEG_BYTES = 8 * 1024 * 1024

export class MjpegSplitter {
  private buffer = new Uint8Array(64 * 1024)
  private used = 0
  private start = -1
  private length: number | null = null

  push(chunk: Uint8Array): Uint8Array[] {
    const size = this.used + chunk.length
    if (size > this.buffer.length) {
      const grown = new Uint8Array(Math.max(size, this.buffer.length * 2))
      grown.set(this.buffer.subarray(0, this.used))
      this.buffer = grown
    }
    this.buffer.set(chunk, this.used)
    const bytes = this.buffer.subarray(0, size)
    const images: Uint8Array[] = []
    let offset = 0
    for (;;) {
      if (this.start < 0) {
        this.start = indexOfPair(bytes, 0xff, 0xd8, offset)
        if (this.start < 0) {
          offset = Math.max(offset, size - 256)
          break
        }
        this.length = contentLengthBefore(bytes, this.start)
      }
      let end: number
      if (this.length !== null) {
        end = this.start + this.length
        if (end > size) break
      } else {
        const marker = indexOfPair(bytes, 0xff, 0xd9, Math.max(this.start + 2, this.used - 1))
        if (marker < 0) {
          if (size - this.start > MAX_JPEG_BYTES) {
            this.start = -1
            offset = size
          }
          break
        }
        end = marker + 2
      }
      if (end - this.start <= MAX_JPEG_BYTES) images.push(bytes.slice(this.start, end))
      this.start = -1
      offset = end
    }
    if (offset > 0) {
      bytes.copyWithin(0, offset)
      if (this.start >= 0) this.start -= offset
    }
    this.used = size - offset
    return images
  }
}

function indexOfPair(bytes: Uint8Array, a: number, b: number, from: number): number {
  for (let i = from; i + 1 < bytes.length; i++) if (bytes[i] === a && bytes[i + 1] === b) return i
  return -1
}

function contentLengthBefore(bytes: Uint8Array, start: number): number | null {
  const window = new TextDecoder().decode(bytes.subarray(Math.max(0, start - 256), start))
  const headersEnd = window.lastIndexOf('\r\n\r\n')
  if (headersEnd < 0 || headersEnd + 4 !== window.length) return null
  const match = /content-length:\s*(\d+)/i.exec(window.slice(window.lastIndexOf('--', headersEnd)))
  if (!match) return null
  const length = Number(match[1])
  return length > 0 && length <= MAX_JPEG_BYTES ? length : null
}
