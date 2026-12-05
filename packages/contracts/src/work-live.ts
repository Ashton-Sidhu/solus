
import { z } from 'zod'
import type { Attribution } from './user'

export const DOCUMENT_LIVE_FIELD = 'default'

const encoded = (maxLength: number) => z.string().max(maxLength).regex(/^[A-Za-z0-9+/]*={0,2}$/)

const MAX_UPDATE = 4 * 1024 * 1024

export const workLiveOpenRequestSchema = z.object({
  workId: z.string().min(1),
  clientKey: z.string().min(8).max(128),
  schemaVersion: z.number().int().min(0),
  stateVector: encoded(64 * 1024),
})
export type WorkLiveOpenRequest = z.infer<typeof workLiveOpenRequestSchema>

export type WorkLiveOpenResult =
  | {
      mode: 'edit' | 'read'
      reason?: 'role' | 'schema'
      update: string
      stateVector: string
      lastSeq: number
      awareness: { clientId: string; update: string }[]
      lock: WorkLiveLock | null
    }
  | { mode: 'unsupported' }

export const workLivePushRequestSchema = z.object({
  workId: z.string().min(1),
  clientKey: z.string().min(8).max(128),
  seq: z.number().int().min(1),
  update: encoded(MAX_UPDATE),
})
export type WorkLivePushRequest = z.infer<typeof workLivePushRequestSchema>

export type WorkLivePushResult =
  | { status: 'accepted' | 'duplicate'; seq: number }
  | { status: 'locked' | 'not-open' | 'read-only' }

export const workLiveAwarenessRequestSchema = z.object({
  workId: z.string().min(1),
  update: encoded(64 * 1024),
})
export type WorkLiveAwarenessRequest = z.infer<typeof workLiveAwarenessRequestSchema>

export const workLiveCloseRequestSchema = z.object({ workId: z.string().min(1) })
export type WorkLiveCloseRequest = z.infer<typeof workLiveCloseRequestSchema>

export interface WorkLiveUpdateEvent {
  workId: string
  update: string
}

export interface WorkLiveAwarenessEvent {
  workId: string
  clientId: string
  update: string | null
}

export interface WorkLiveLock {
  by: Attribution | null
}

export interface WorkLiveStateEvent {
  workId: string
  lock: WorkLiveLock | null
}

const CHUNK = 0x8000

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + CHUNK))
  }
  return btoa(binary)
}

export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}
