import { z } from 'zod'
import type { HostListing } from './host-list'

export const hostPairRequestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  code: z.string().trim().min(1).max(2048).optional(),
  checkCode: z.string().trim().length(9).optional(),
  label: z.string().trim().min(1).max(200).optional(),
}).strict().refine((request) => !(request.code && request.checkCode), { message: 'Give a pairing code or a check code, not both.' })
export type HostPairRequest = z.infer<typeof hostPairRequestSchema>

export interface HostPairing {
  listing: HostListing
  pairedAt: number
  url?: string
  health?: HostPairingHealth
}

export interface HostPairingHealth {
  lastReachedAt: number
  lastError: string | null
  expiresAt: number | null
}

export interface HostPairingsSnapshot {
  hosts: HostPairing[]
  forgotten: string[]
  introductions?: Array<{ listing: HostListing; introducedAt: number }>
}

export interface HostClientPairing {
  listing: HostListing
  url: string
  code: string
}
