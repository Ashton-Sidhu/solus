import { z } from 'zod'


export const RESOURCE_WATCH_STATES = ['starting', 'watching', 'changed', 'needs-sign-in', 'unreachable', 'ended'] as const
export type ResourceWatchState = (typeof RESOURCE_WATCH_STATES)[number]

export const RESOURCE_WATCH_END_REASONS = ['stopped', 'agent', 'limit', 'expired', 'host-restarted', 'server-stopped', 'session-archived', 'removed', 'refused'] as const
export type ResourceWatchEndReason = (typeof RESOURCE_WATCH_END_REASONS)[number]

export interface ResourceWatch {
  id: string
  sessionId: string
  integrationName: string
  uri: string
  name: string
  state: ResourceWatchState
  endReason?: ResourceWatchEndReason
  message?: string
  wakes: number
  createdAt: number
  updatedAt: number
  expiresAt: number
}

export function resourceWatchIsLive(watch: Pick<ResourceWatch, 'state'>): boolean {
  return watch.state !== 'ended'
}

export const integrationResourceWatchListRequestSchema = z.object({ sessionId: z.string().min(1) })
export type IntegrationResourceWatchListRequest = z.infer<typeof integrationResourceWatchListRequestSchema>

export const integrationResourceWatchStopRequestSchema = z.object({ sessionId: z.string().min(1), id: z.string().min(1) })
export type IntegrationResourceWatchStopRequest = z.infer<typeof integrationResourceWatchStopRequestSchema>

export interface ResourceWatchChangedEvent {
  sessionId: string
  watch: ResourceWatch
}

export function resourceWatchWakeHeader(label: string): string {
  return `A watched MCP resource changed: ${label}`
}

const WAKE_HEADER = /^A watched MCP resource changed: (.+)$/

export interface ResourceWatchWake {
  label: string
  body: string
}

export function resourceWatchWake(text: string): ResourceWatchWake | null {
  const trimmed = text.trimStart()
  const lineEnd = trimmed.indexOf('\n')
  const header = WAKE_HEADER.exec(lineEnd === -1 ? trimmed : trimmed.slice(0, lineEnd))
  if (!header) return null
  return { label: header[1]!, body: lineEnd === -1 ? '' : trimmed.slice(lineEnd + 1).trim() }
}
