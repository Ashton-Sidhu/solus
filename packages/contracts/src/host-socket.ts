import { z } from 'zod'
import { socketHandshakeSchema } from './uplink'
import { hostEventEnvelopeSchema } from './host-events'
import type { BrowserFrameHeader } from './browser-types'


export const HOST_SOCKET_PATH = '/ws'
export const HOST_SOCKET_PROTOCOL_VERSION = 1
export const HOST_SOCKET_PING_INTERVAL_MS = 15_000
export const HOST_SOCKET_PING_TIMEOUT_MS = 75_000
export const HELLO_MAX_BYTES = 64 * 1024
// The largest request with a fixed bound is a Solus API body: about 16.8 million characters, up to 3 bytes each.
// Prompts can also carry images inline, so this leaves room for seven at the 10 MB attachment limit.
export const CLIENT_MESSAGE_MAX_BYTES = 100 * 1024 * 1024
const TEXT_FRAME_PART_UNITS = 16 * 1024
export const TEXT_FRAME_PART_MARK = '\u001e'

export const HOST_SOCKET_CLOSE = {
  unavailable: 1011,
  restarting: 1012,
  refused: 4001,
  ended: 4002,
  protocol: 4003,
  silent: 4004,
} as const

export const eventResumeSchema = z.object({
  epoch: z.string().min(1).max(64),
  seq: z.number().int().min(0),
})
export type EventResume = z.infer<typeof eventResumeSchema>

export const helloFrameSchema = socketHandshakeSchema.extend({
  t: z.literal('hello'),
  v: z.number().int(),
  resume: eventResumeSchema.optional(),
  frameParts: z.literal(true).optional(),
})
export type HelloFrame = z.infer<typeof helloFrameSchema>

const rpcRequestFrameSchema = z.object({
  t: z.literal('rpc'),
  id: z.string().min(1).max(128),
  method: z.string().min(1).max(256),
  args: z.array(z.unknown()),
})

const replyFrameSchema = z.object({
  t: z.literal('reply'),
  id: z.string().min(1).max(128),
  payload: z.unknown(),
})

const pongFrameSchema = z.object({ t: z.literal('pong') })

export const clientFrameSchema = z.discriminatedUnion('t', [helloFrameSchema, rpcRequestFrameSchema, replyFrameSchema, pongFrameSchema])
export type ClientFrame = z.infer<typeof clientFrameSchema>

export const hostSocketRefusalCodeSchema = z.enum(['UNAUTHORIZED', 'PROTOCOL'])
export type HostSocketRefusalCode = z.infer<typeof hostSocketRefusalCodeSchema>

const welcomeFrameSchema = z.object({
  t: z.literal('welcome'),
  epoch: z.string(),
  seq: z.number().int().min(0),
  recovered: z.boolean(),
})

const refusedFrameSchema = z.object({
  t: z.literal('refused'),
  code: z.string(),
  message: z.string(),
})


const rpcResultFrameSchema = z.object({
  t: z.literal('result'),
  id: z.string(),
  result: z.unknown().optional(),
  error: z.object({
    message: z.string().optional().catch(undefined),
    code: z.string().optional().catch(undefined),
  }).optional().catch(undefined),
})

const eventFrameSchema = z.object({
  t: z.literal('event'),
  seq: z.number().int(),
  event: hostEventEnvelopeSchema,
})

const serverRequestFrameSchema = z.object({
  t: z.literal('request'),
  id: z.string(),
  event: z.string(),
  payload: z.unknown(),
})

const pingFrameSchema = z.object({ t: z.literal('ping') })

export const hostWaitStateSchema = z.enum(['waking', 'updating'])
export type HostWaitState = z.infer<typeof hostWaitStateSchema>

const hostStateFrameSchema = z.object({
  t: z.literal('host-state'),
  state: hostWaitStateSchema,
  phase: z.string().optional(),
})

export const serverFrameSchema = z.discriminatedUnion('t', [
  welcomeFrameSchema,
  refusedFrameSchema,
  rpcResultFrameSchema,
  eventFrameSchema,
  serverRequestFrameSchema,
  pingFrameSchema,
  hostStateFrameSchema,
])
export type ServerFrame = z.infer<typeof serverFrameSchema>
export type ServerFrameInput = z.input<typeof serverFrameSchema>
export type WelcomeFrame = z.infer<typeof welcomeFrameSchema>
export type RefusedFrame = z.infer<typeof refusedFrameSchema>
export type RpcResultFrame = z.infer<typeof rpcResultFrameSchema>
export type HostStateFrame = z.infer<typeof hostStateFrameSchema>

export function hostSocketUrl(serverUrl: string): string {
  const url = new URL(HOST_SOCKET_PATH, serverUrl)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}

export function isClientMessageTooLarge(text: string): boolean {
  if (text.length * 3 <= CLIENT_MESSAGE_MAX_BYTES) return false
  return text.length > CLIENT_MESSAGE_MAX_BYTES || new TextEncoder().encode(text).length > CLIENT_MESSAGE_MAX_BYTES
}

export function splitTextFrame(text: string): string[] {
  if (text.length <= TEXT_FRAME_PART_UNITS) return [text]
  const parts: string[] = []
  let start = 0
  while (text.length - start > TEXT_FRAME_PART_UNITS) {
    const end = start + TEXT_FRAME_PART_UNITS
    const lastUnit = text.charCodeAt(end - 1)
    const cut = lastUnit >= 0xd800 && lastUnit <= 0xdbff ? end - 1 : end
    parts.push(TEXT_FRAME_PART_MARK + text.slice(start, cut))
    start = cut
  }
  parts.push(text.slice(start))
  return parts
}

export function encodeBrowserFrame(header: BrowserFrameHeader, data: Uint8Array): Uint8Array {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header))
  const frame = new Uint8Array(4 + headerBytes.length + data.byteLength)
  new DataView(frame.buffer).setUint32(0, headerBytes.length)
  frame.set(headerBytes, 4)
  frame.set(data, 4 + headerBytes.length)
  return frame
}

const browserFrameHeaderSchema = z.object({ browserPageId: z.string().min(1), seq: z.number() })
const headerDecoder = new TextDecoder()

export function decodeBrowserFrame(frame: ArrayBuffer): { header: BrowserFrameHeader; data: Uint8Array } | null {
  if (frame.byteLength < 4) return null
  const headerLength = new DataView(frame).getUint32(0)
  if (4 + headerLength > frame.byteLength) return null
  try {
    const header = browserFrameHeaderSchema.safeParse(JSON.parse(headerDecoder.decode(new Uint8Array(frame, 4, headerLength))))
    return header.success ? { header: header.data, data: new Uint8Array(frame, 4 + headerLength) } : null
  } catch {
    return null
  }
}
