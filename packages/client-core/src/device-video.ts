import type { DeviceScreenConfig } from '@solus/contracts/device-types'
import type { DeviceVideoPacket } from '@solus/client-core/device-hub-stream'


export type DeviceVideoStatus =
  | { kind: 'connecting' }
  | { kind: 'streaming' }
  | { kind: 'unsupported'; codec: string }
  | { kind: 'ended'; detail: string }

export type DrawableFrame = VideoFrameLike | ImageBitmapLike

export interface DeviceVideoEvents {
  present(source: DrawableFrame, width: number, height: number, kind: 'video' | 'jpeg' | 'seed'): void
  status(status: DeviceVideoStatus): void
  screen(screen: DeviceScreenConfig | null): void
  needsKeyframe(): void
  hasRenderScheduler?(): boolean
}

export type FrameTransform = [number, number, number, number, number, number]

export interface DeviceFramePlacement { width: number; height: number; transform: FrameTransform }

export function framePlacement(screen: DeviceScreenConfig | null, width: number, height: number): DeviceFramePlacement {
  const upright: DeviceFramePlacement = { width, height, transform: [1, 0, 0, 1, 0, 0] }
  if (!screen || screen.width > screen.height) return upright
  switch (screen.orientation) {
    case 'landscape_left':
      return { width: height, height: width, transform: [0, 1, -1, 0, height, 0] }
    case 'landscape_right':
      return { width: height, height: width, transform: [0, -1, 1, 0, 0, width] }
    case 'portrait_upside_down':
      return { width, height, transform: [-1, 0, 0, -1, width, height] }
    default:
      return upright
  }
}

export interface DecoderConfig {
  codec: string
  description?: Uint8Array
  optimizeForLatency?: boolean
}

export interface EncodedChunkInit {
  type: 'key' | 'delta'
  timestamp: number
  data: Uint8Array
}

export interface EncodedChunkLike {
  readonly type: string
}

export interface VideoCodecs {
  createDecoder(init: { output: (frame: VideoFrameLike) => void; error: (error: Error) => void }): VideoDecoderLike
  isConfigSupported(config: DecoderConfig): Promise<{ supported?: boolean }>
  createChunk(init: EncodedChunkInit): EncodedChunkLike
}

export type DecodeImage = (blob: Blob) => Promise<ImageBitmapLike>

export interface VideoFrameLike {
  displayWidth: number
  displayHeight: number
  close(): void
}

export interface ImageBitmapLike {
  width: number
  height: number
  close(): void
}

export interface VideoDecoderLike {
  state: string
  decodeQueueSize: number
  configure(config: DecoderConfig): void
  decode(chunk: EncodedChunkLike): void
  close(): void
}

const SOFT_DECODE_QUEUE = 8
const FRAME_DURATION_US = 16_667

export function browserVideoCodecs(): VideoCodecs | null {
  if (!('VideoDecoder' in globalThis) || !('EncodedVideoChunk' in globalThis)) return null
  return {
    createDecoder: (init) => new VideoDecoder(init),
    isConfigSupported: (config) => VideoDecoder.isConfigSupported(config),
    createChunk: (init) => new EncodedVideoChunk(init),
  }
}

export class DeviceVideoDecoder {
  private decoder: VideoDecoderLike | null = null
  private awaitingKey = true
  private generation = -1
  private configuring: Promise<void> | null = null
  private config: DecoderConfig | null = null
  private readonly pending: { isKey: boolean; data: Uint8Array; timestamp: number | undefined }[] = []
  private pendingOverflow = false
  private closed = false
  private streaming = false
  private timestamp = 0
  private epoch = 0
  private nextFrame: VideoFrameLike | null = null
  private paintRequest: number | null = null
  private jpegInFlight = false
  private pendingJpeg: Uint8Array | null = null
  private imageEpoch = 0
  private videoGeneration: number | null = null

  constructor(
    private readonly events: DeviceVideoEvents,
    private readonly codecs: VideoCodecs | null,
    private readonly decodeImage: DecodeImage,
  ) {
    events.status({ kind: 'connecting' })
  }

  push(header: DeviceVideoPacket, data: Uint8Array): void {
    if (this.closed) return
    if (header.streamGeneration !== this.generation) {
      this.generation = header.streamGeneration
      this.videoGeneration = null
      this.resetImages()
      this.resetDecoder()
    }
    switch (header.kind) {
      case 'connecting':
        this.streaming = false
        this.events.status({ kind: 'connecting' })
        return
      case 'screen':
        this.events.screen(header.screen ?? null)
        return
      case 'ended':
        this.resetImages()
        this.resetDecoder()
        this.streaming = false
        this.events.status({ kind: 'ended', detail: header.detail ?? 'The device stream ended.' })
        return
      case 'jpeg':
      case 'seed':
        this.paintJpeg(data, header.kind === 'seed')
        return
      case 'config':
        this.configure(header.codec ?? 'avc1.42E01E', header.format === 'avcc' ? data : undefined)
        return
      case 'key':
      case 'delta':
        this.decode(header.kind === 'key', data, header.timestamp)
    }
  }

  private configure(codec: string, description: Uint8Array | undefined): void {
    this.resetDecoder()
    const config: DecoderConfig = { codec, optimizeForLatency: true }
    if (description) config.description = description
    this.config = config
    const codecs = this.codecs
    if (!codecs) {
      this.events.status({ kind: 'unsupported', codec })
      return
    }
    const epoch = ++this.epoch
    this.configuring = codecs.isConfigSupported(config)
      .catch(() => ({ supported: false }))
      .then((support) => {
        if (this.closed || epoch !== this.epoch) return
        if (!support.supported) {
          this.events.status({ kind: 'unsupported', codec })
          return
        }
        const decoder = codecs.createDecoder({
          output: (frame) => {
            if (this.decoder !== decoder || this.closed) return frame.close()
            this.videoGeneration = this.generation
            this.nextFrame?.close()
            this.nextFrame = frame
            if (this.paintRequest !== null) return
            if (!this.streaming || this.events.hasRenderScheduler?.() || !globalThis.requestAnimationFrame) {
              this.paintVideo()
            } else {
              this.paintRequest = requestAnimationFrame(() => this.paintVideo())
            }
          },
          error: () => {
            if (this.decoder !== decoder) return
            this.recover()
          },
        })
        try {
          decoder.configure(config)
          this.decoder = decoder
          this.awaitingKey = true
          const pending = this.pending.splice(0)
          const overflow = this.pendingOverflow
          this.pendingOverflow = false
          for (const frame of pending) {
            if (epoch !== this.epoch) break
            this.decode(frame.isKey, frame.data, frame.timestamp)
          }
          if (overflow) this.events.needsKeyframe()
        } catch {
          decoder.close()
          this.events.status({ kind: 'unsupported', codec })
        }
      })
      .finally(() => {
        if (epoch === this.epoch) {
          this.configuring = null
          this.pending.length = 0
        }
      })
  }

  private decode(isKey: boolean, data: Uint8Array, timestamp: number | undefined): void {
    if (this.configuring && !this.decoder) {
      if (isKey) {
        this.pending.length = 0
        this.pendingOverflow = false
      }
      if (!isKey && this.pending.length === 0) return
      if (this.pending.length >= SOFT_DECODE_QUEUE) {
        this.pending.length = 0
        this.pendingOverflow = true
        return
      }
      this.pending.push({ isKey, data, timestamp })
      return
    }
    const decoder = this.decoder
    if (!decoder || decoder.state !== 'configured' || !this.codecs) return
    if (this.awaitingKey) {
      if (!isKey) {
        this.events.needsKeyframe()
        return
      }
      this.awaitingKey = false
    }
    if (decoder.decodeQueueSize > SOFT_DECODE_QUEUE) {
      this.recover()
      return
    }
    try {
      decoder.decode(this.codecs.createChunk({ type: isKey ? 'key' : 'delta', timestamp: timestamp ?? this.timestamp, data }))
      this.timestamp += FRAME_DURATION_US
    } catch {
      this.recover()
    }
  }

  private recover(): void {
    const config = this.config
    if (config) this.configure(config.codec, config.description)
    else this.resetDecoder()
    this.streaming = false
    this.events.status({ kind: 'connecting' })
    this.events.needsKeyframe()
  }

  private paintVideo(): void {
    this.paintRequest = null
    const frame = this.nextFrame
    this.nextFrame = null
    if (!frame) return
    try {
      this.presented(frame, frame.displayWidth, frame.displayHeight, 'video')
    } finally {
      frame.close()
    }
  }

  private paintJpeg(data: Uint8Array, seed: boolean): void {
    if (seed && this.videoGeneration === this.generation) return
    if (this.jpegInFlight) {
      if (!seed) this.pendingJpeg = data
      return
    }
    this.jpegInFlight = true
    const imageEpoch = this.imageEpoch
    void this.decodeImage(new Blob([new Uint8Array(data)], { type: 'image/jpeg' }))
      .then((bitmap) => {
        try {
          if (!this.closed && imageEpoch === this.imageEpoch && (!seed || this.videoGeneration !== this.generation)) {
            this.presented(bitmap, bitmap.width, bitmap.height, seed ? 'seed' : 'jpeg')
          }
        } finally {
          bitmap.close()
        }
      })
      .catch(() => {})
      .finally(() => {
        if (imageEpoch !== this.imageEpoch) return
        this.jpegInFlight = false
        const pending = this.pendingJpeg
        this.pendingJpeg = null
        if (pending) this.paintJpeg(pending, false)
      })
  }

  private presented(source: DrawableFrame, width: number, height: number, kind: 'video' | 'jpeg' | 'seed'): void {
    this.events.present(source, width, height, kind)
    if (!this.streaming) {
      this.streaming = true
      this.events.status({ kind: 'streaming' })
    }
  }

  private resetImages(): void {
    this.imageEpoch++
    this.pendingJpeg = null
    this.jpegInFlight = false
  }

  private resetDecoder(): void {
    if (this.paintRequest !== null) cancelAnimationFrame(this.paintRequest)
    this.paintRequest = null
    this.nextFrame?.close()
    this.nextFrame = null
    this.epoch++
    this.configuring = null
    this.pending.length = 0
    this.pendingOverflow = false
    try {
      this.decoder?.close()
    } catch {
    }
    this.decoder = null
    this.awaitingKey = true
  }

  close(): void {
    this.closed = true
    this.resetImages()
    this.resetDecoder()
  }

  async settled(): Promise<void> {
    await this.configuring
  }
}
