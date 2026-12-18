import type {
  DeviceButton,
  DeviceInput,
  DevicePlatform,
  DeviceScreenConfig,
} from '@solus/contracts/device-types'
import {
  AvccDemuxer,
  androidButtonName,
  androidInput,
  androidKeyMessage,
  avcCodecString,
  hidUsageForCode,
  iosButtonName,
  iosInput,
  iosRawPoint,
  isVideoSessionMessage,
  nextOrientation,
  parseIosHelperPacket,
  parseSemuPacket,
  scanAccessUnit,
} from './device-protocol'
import { iosTextKeys } from './device-text-keys'
import { MjpegSplitter, webUpstream, type DeviceUpstream, type UpstreamSocket } from './device-upstream'


const RETRY_DELAY_MS = 1_000
const SOCKET_OPEN_TIMEOUT_MS = 5_000
const KEYFRAME_REQUEST_INTERVAL_MS = 2_000
const PRIME_TIMEOUT_MS = 2_000
const VIDEO_STALL_TIMEOUT_MS = 15_000
const URL_REUSE_MS = 30_000
const WHEEL_GESTURE_END_MS = 150
const MIN_WHEEL_TRAVEL = 0.02
const IOS_FIRST_MODIFIER = 0xe0
const IOS_LAST_MODIFIER = 0xe7

export type DeviceVideoFormat = 'h264' | 'jpeg'

export interface DeviceVideoPacket {
  kind: 'config' | 'key' | 'delta' | 'jpeg' | 'seed' | 'screen' | 'ended' | 'connecting'
  streamGeneration: number
  codec?: string
  format?: 'avcc' | 'annexb'
  timestamp?: number
  screen?: DeviceScreenConfig | null
  detail?: string
}

export interface DeviceHubStreamOptions {
  platform: DevicePlatform
  format: DeviceVideoFormat
  serveSimOnly?: boolean
  video?: boolean
  openUrl: () => Promise<string>
  onPacket: (packet: DeviceVideoPacket, data: Uint8Array) => void
  upstream?: DeviceUpstream
  now?: () => number
  delay?: (ms: number) => Promise<void>
  setTimer?: (callback: () => void, ms: number) => () => void
}

type UpstreamMessage = string | Uint8Array

export class DeviceStreamEnded extends Error {}

export class DeviceHubStream {
  private closed = false
  private streamGeneration = 0
  private screen: DeviceScreenConfig | null = null
  private heldPointer: { x: number; y: number } | null = null
  private readonly heldKeys = new Set<number>()
  private wheel: { originX: number; originY: number; x: number; y: number; isDown: boolean; cancelEnd: () => void } | null = null
  private hasConfig = false
  private codec: string | null = null
  private socket: UpstreamSocket | null = null
  private socketOpen = false
  private socketWaiters: (() => void)[] = []
  private lastKeyframeRequest = Number.NEGATIVE_INFINITY
  private videoRead: AbortController | null = null
  private restartVideo = false
  private readonly aborts = new Set<AbortController>()
  private openingUrl: Promise<string> | null = null
  private url: { value: string; at: number } | null = null
  private readonly upstream: DeviceUpstream
  private readonly now: () => number
  private readonly delay: (ms: number) => Promise<void>
  private readonly setTimer: (callback: () => void, ms: number) => () => void

  constructor(private readonly options: DeviceHubStreamOptions) {
    this.upstream = options.upstream ?? webUpstream
    this.now = options.now ?? Date.now
    this.delay = options.delay ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.setTimer = options.setTimer ?? ((callback, ms) => {
      const timer = setTimeout(callback, ms)
      return () => clearTimeout(timer)
    })
  }

  private get iosWire(): boolean { return this.options.platform === 'ios' || this.options.serveSimOnly === true }

  start(): void {
    void this.connectSocket()
    if (this.iosWire && this.options.video !== false) void this.readVideo(this.options.format === 'jpeg' ? 'video.mjpeg' : 'video.avcc')
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.wheel?.cancelEnd()
    this.wheel = null
    this.releaseKeys()
    for (const abort of this.aborts) abort.abort()
    this.aborts.clear()
    const socket = this.socket
    this.socket = null
    this.socketOpen = false
    socket?.close()
  }

  private emit(packet: Omit<DeviceVideoPacket, 'streamGeneration'>, data: Uint8Array = new Uint8Array()): void {
    if (!this.closed) this.options.onPacket({ ...packet, streamGeneration: this.streamGeneration }, data)
  }

  private end(reason: DeviceStreamEnded): void {
    if (this.closed) return
    this.emit({ kind: 'ended', detail: reason.message })
    this.close()
  }

  private async base(): Promise<string> {
    if (this.url && this.now() - this.url.at < URL_REUSE_MS) return this.url.value
    this.openingUrl ??= this.options.openUrl().then((value) => {
      this.url = { value, at: this.now() }
      return value
    }).finally(() => { this.openingUrl = null })
    return this.openingUrl
  }

  private async read(route: string, onChunk: (chunk: Uint8Array, stop: () => void) => void, timeoutMs?: number, onStart?: (abort: AbortController) => void, idleTimeoutMs?: number): Promise<void> {
    const abort = new AbortController()
    this.aborts.add(abort)
    onStart?.(abort)
    const timer = timeoutMs === undefined ? null : setTimeout(() => abort.abort(), timeoutMs)
    let cancelIdle: (() => void) | undefined
    const watch = () => {
      cancelIdle?.()
      if (idleTimeoutMs !== undefined) cancelIdle = this.setTimer(() => abort.abort(), idleTimeoutMs)
    }
    try {
      const url = `${await this.base()}/${route}`
      watch()
      await this.upstream.readBody(url, abort.signal, (chunk) => {
        watch()
        onChunk(chunk, () => abort.abort())
      })
    } finally {
      cancelIdle?.()
      if (timer) clearTimeout(timer)
      this.aborts.delete(abort)
    }
  }


  private async readVideo(route: 'video.avcc' | 'video.mjpeg'): Promise<void> {
    while (!this.closed) {
      try {
        if (route === 'video.mjpeg') {
          const splitter = new MjpegSplitter()
          await this.read(route, (chunk) => {
            for (const image of splitter.push(chunk)) this.emit({ kind: 'jpeg' }, image)
          }, undefined, (abort) => { this.videoRead = abort }, VIDEO_STALL_TIMEOUT_MS)
        } else {
          const demuxer = new AvccDemuxer()
          await this.read(route, (chunk) => {
            for (const envelope of demuxer.push(chunk)) {
              if (envelope.type === 'description') this.emit({ kind: 'config', codec: avcCodecString(envelope.payload), format: 'avcc' }, envelope.payload)
              else if (envelope.type === 'seed') this.emit({ kind: 'seed' }, envelope.payload)
              else this.emit({ kind: envelope.type === 'keyframe' ? 'key' : 'delta' }, envelope.payload)
            }
          }, undefined, (abort) => { this.videoRead = abort }, VIDEO_STALL_TIMEOUT_MS)
        }
      } catch (error) {
        if (error instanceof DeviceStreamEnded) return this.end(error)
      }
      this.videoRead = null
      if (this.closed) return
      this.streamGeneration++
      this.emit({ kind: 'connecting' })
      if (this.restartVideo) {
        this.restartVideo = false
        continue
      }
      await this.delay(RETRY_DELAY_MS)
    }
  }


  private async primeIosCapture(): Promise<void> {
    try {
      await this.read('video.mjpeg', (_chunk, stop) => stop(), PRIME_TIMEOUT_MS)
    } catch (error) {
      if (error instanceof DeviceStreamEnded) throw error
    }
  }

  private async connectSocket(): Promise<void> {
    while (!this.closed) {
      let url: string
      try {
        if (this.iosWire && !this.options.serveSimOnly && this.options.video !== false) await this.primeIosCapture()
        url = `${(await this.base()).replace(/^http/, 'ws')}/socket${!this.iosWire && this.options.video === false ? '?video=0' : ''}`
      } catch (error) {
        if (error instanceof DeviceStreamEnded) return this.end(error)
        await this.delay(RETRY_DELAY_MS)
        continue
      }
      if (this.closed) return
      await new Promise<void>((resolve) => this.openSocket(url, resolve))
      if (this.closed) return
      await this.delay(RETRY_DELAY_MS)
    }
  }

  private openSocket(url: string, onEnd: () => void): void {
    const socket = this.upstream.openSocket(url, {
      onOpen: () => {
        if (this.socket !== socket) return
        this.socketOpen = true
        if (this.iosWire) {
          socket.send(iosInput.hardwareKeyboard(false))
          for (let usage = IOS_FIRST_MODIFIER; usage <= IOS_LAST_MODIFIER; usage++) socket.send(iosInput.key('up', usage))
        }
        for (const resolve of this.socketWaiters.splice(0)) resolve()
      },
      onMessage: (data) => {
        if (this.socket !== socket) return
        if (this.iosWire) this.iosMessage(data)
        else this.androidMessage(data)
      },
      onClose: () => {
        if (this.socket !== socket) return
        this.socket = null
        this.socketOpen = false
        this.heldPointer = null
        this.wheel?.cancelEnd()
        this.wheel = null
        if (!this.iosWire) {
          this.hasConfig = false
          this.codec = null
          this.streamGeneration++
        }
        onEnd()
      },
    })
    this.socket = socket
  }

  private iosMessage(data: Uint8Array | string): void {
    if (!(data instanceof Uint8Array)) return
    const screen = parseIosHelperPacket(data)
    if (!screen) return
    const previous = this.screen
    if (previous && previous.width === screen.width && previous.height === screen.height
      && previous.orientation === screen.orientation && previous.screenId === screen.screenId) return
    this.screenChanged(screen)
  }

  private androidMessage(data: Uint8Array | string): void {
    if (!(data instanceof Uint8Array)) {
      if (isVideoSessionMessage(data)) {
        this.hasConfig = false
        this.codec = null
        this.screenChanged(null)
        this.lastKeyframeRequest = Number.NEGATIVE_INFINITY
        this.requestKeyframe()
      }
      return
    }
    const packet = parseSemuPacket(data)
    const scanned = packet.isKey === null || (packet.isKey && !this.hasConfig) ? scanAccessUnit(packet.data) : null
    const isKey = packet.isKey ?? scanned?.isKey ?? false
    if (scanned?.sps) {
      const codec = avcCodecString(scanned.sps)
      if (this.codec !== codec) {
        this.codec = codec
        this.hasConfig = true
        this.emit({ kind: 'config', codec, format: 'annexb' })
      }
    }
    if (!this.hasConfig) {
      if (!isKey) this.requestKeyframe()
      return
    }
    this.emit(packet.timestamp == null ? { kind: isKey ? 'key' : 'delta' } : { kind: isKey ? 'key' : 'delta', timestamp: packet.timestamp }, packet.data)
  }

  requestKeyframe(): void {
    const now = this.now()
    if (now - this.lastKeyframeRequest < KEYFRAME_REQUEST_INTERVAL_MS) return
    this.lastKeyframeRequest = now
    if (!this.iosWire) {
      this.socket?.send(androidInput.resetVideo())
      return
    }
    if (this.options.format !== 'h264' || !this.videoRead) return
    this.restartVideo = true
    this.videoRead.abort()
  }

  private screenChanged(screen: DeviceScreenConfig | null): void {
    this.wheel?.cancelEnd()
    this.wheel = null
    const held = this.heldPointer
    if (held) {
      this.heldPointer = null
      this.socket?.send(this.touch('up', held.x, held.y))
    }
    this.screen = screen
    this.emit({ kind: 'screen', screen })
  }


  private async openedSocket(): Promise<UpstreamSocket> {
    if (!this.socketOpen) {
      await Promise.race([
        new Promise<void>((resolve) => this.socketWaiters.push(resolve)),
        this.delay(SOCKET_OPEN_TIMEOUT_MS),
      ])
    }
    if (!this.socket || !this.socketOpen) throw new Error('Input cannot reach the device right now. Reconnecting.')
    return this.socket
  }

  async send(inputs: DeviceInput[]): Promise<void> {
    const messages = coalesce(inputs).flatMap((input) => this.messagesFor(input))
    const socket = await this.openedSocket()
    for (const message of messages) socket.send(message)
  }

  private touch(phase: 'down' | 'move' | 'up', x: number, y: number): UpstreamMessage {
    if (!this.iosWire) return androidInput.touch(phase, x, y)
    const point = iosRawPoint(this.screen, x, y)
    return iosInput.touch(phase === 'down' ? 'begin' : phase === 'move' ? 'move' : 'end', point.x, point.y)
  }

  private messagesFor(input: DeviceInput): UpstreamMessage[] {
    switch (input.kind) {
      case 'pointer': return this.pointerMessages(input)
      case 'scroll': return this.scrollMessages(input)
      case 'text': return this.textMessages(input.text)
      case 'key': return this.keyMessages(input)
      case 'button': return [this.buttonMessage(input.button)]
      case 'rotate':
        if (!this.iosWire) throw new Error('Rotate Android emulators with the orientation control in Tools.')
        return [iosInput.orientation(nextOrientation(this.screen?.orientation ?? 'portrait'))]
    }
  }

  private pointerMessages(input: Extract<DeviceInput, { kind: 'pointer' }>): UpstreamMessage[] {
    if (input.phase === 'down') {
      const lifted = this.liftWheel()
      this.heldPointer = { x: input.x, y: input.y }
      return [...lifted, this.touch('down', input.x, input.y)]
    }
    if (!this.heldPointer) return []
    if (input.phase === 'move') {
      this.heldPointer = { x: input.x, y: input.y }
      return [this.touch('move', input.x, input.y)]
    }
    this.heldPointer = null
    return [this.touch('up', input.x, input.y)]
  }

  private scrollMessages(input: Extract<DeviceInput, { kind: 'scroll' }>): UpstreamMessage[] {
    if (this.heldPointer && !this.wheel?.isDown) return []
    if (this.iosWire) {
      const point = iosRawPoint(this.screen, input.x, input.y)
      const end = iosRawPoint(this.screen, input.x + input.deltaX, input.y + input.deltaY)
      return [iosInput.scroll(point.x, point.y, end.x - point.x, end.y - point.y)]
    }
    const clamp = (value: number) => Math.min(1, Math.max(0, value))
    const wheel = this.wheel ?? { originX: input.x, originY: input.y, x: input.x, y: input.y, isDown: false, cancelEnd: () => {} }
    this.wheel = wheel
    wheel.x = clamp(wheel.x - input.deltaX)
    wheel.y = clamp(wheel.y - input.deltaY)
    wheel.cancelEnd()
    wheel.cancelEnd = this.setTimer(() => {
      for (const message of this.liftWheel()) this.socket?.send(message)
    }, WHEEL_GESTURE_END_MS)
    const out: UpstreamMessage[] = []
    if (!wheel.isDown) {
      if (Math.hypot(wheel.x - wheel.originX, wheel.y - wheel.originY) < MIN_WHEEL_TRAVEL) return out
      wheel.isDown = true
      out.push(this.touch('down', wheel.originX, wheel.originY))
    }
    this.heldPointer = { x: wheel.x, y: wheel.y }
    out.push(this.touch('move', wheel.x, wheel.y))
    if (wheel.x === 0 || wheel.x === 1 || wheel.y === 0 || wheel.y === 1) out.push(...this.liftWheel())
    return out
  }

  private liftWheel(): UpstreamMessage[] {
    const wheel = this.wheel
    if (!wheel) return []
    wheel.cancelEnd()
    this.wheel = null
    if (!wheel.isDown) return []
    this.heldPointer = null
    return [this.touch('up', wheel.x, wheel.y)]
  }

  private textMessages(text: string): UpstreamMessage[] {
    if (!this.iosWire) return [androidInput.text(text)]
    return iosTextKeys(text).flatMap((key) => [
      ...(key.shift ? [iosInput.key('down', 0xe1)] : []),
      iosInput.key('down', key.usage),
      iosInput.key('up', key.usage),
      ...(key.shift ? [iosInput.key('up', 0xe1)] : []),
    ])
  }

  releaseKeys(): void {
    if (this.socketOpen) for (const usage of this.heldKeys) this.socket?.send(iosInput.key('up', usage))
    this.heldKeys.clear()
  }

  private keyMessages(input: Extract<DeviceInput, { kind: 'key' }>): UpstreamMessage[] {
    if (this.iosWire) {
      const usage = hidUsageForCode(input.code)
      if (usage === null) return []
      if (input.phase === 'down') this.heldKeys.add(usage)
      else this.heldKeys.delete(usage)
      return [iosInput.key(input.phase, usage)]
    }
    if (input.phase !== 'down') return []
    const message = androidKeyMessage(input.key, input.hasModifier === true)
    return message ? [message] : []
  }

  private buttonMessage(button: DeviceButton): UpstreamMessage {
    if (!this.iosWire) return androidInput.button(androidButtonName(button))
    const hardwareButton = this.options.serveSimOnly && button === 'recents' ? 'appSwitcher' : button
    const name = this.options.serveSimOnly && this.options.platform === 'android' && button === 'back' ? 'back' : iosButtonName(hardwareButton)
    if (!name) throw new Error(`iOS Simulators have no ${button} button.`)
    return iosInput.button(name)
  }
}

export function coalesce(inputs: DeviceInput[]): DeviceInput[] {
  const out: DeviceInput[] = []
  for (const input of inputs) {
    const previous = out.at(-1)
    if (input.kind === 'pointer' && input.phase === 'move' && previous?.kind === 'pointer' && previous.phase === 'move') {
      out[out.length - 1] = input
    } else {
      out.push(input)
    }
  }
  return out
}
