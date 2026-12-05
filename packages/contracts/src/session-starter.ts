import { z } from 'zod'
import type { SessionPlace, SessionStarter, SessionStarterFromHost } from './types'

export const sessionPlaceSchema: z.ZodType<SessionPlace> = z.enum(['chat', 'project'])

const id = z.string().min(1).max(256)

export const sessionStarterSchema: z.ZodType<SessionStarter> = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('person'), personKey: id,
    fork: z.strictObject({ sourceSessionId: id, sourceThreadId: id, pointId: id, historySessionId: id.optional() }).optional(),
  }),
  z.strictObject({ kind: z.literal('automation'), automationId: id, runId: id }),
  z.strictObject({ kind: z.literal('webhook'), webhookId: id, deliveryId: id }),
  z.strictObject({ kind: z.literal('session'), sessionId: id, hostLabel: z.string().min(1).max(256).optional() }),
])

export const sessionStarterFromHostSchema: z.ZodType<SessionStarterFromHost> = z.strictObject({
  kind: z.literal('session'),
  sessionId: id,
  hostLabel: z.string().min(1).max(256),
})

export function hostStarterOf(startedBy: SessionStarter | null | undefined): SessionStarterFromHost | null {
  return startedBy?.kind === 'session' && startedBy.hostLabel ? { ...startedBy, hostLabel: startedBy.hostLabel } : null
}

export function parseStoredStarter(json: string | null): SessionStarter | null {
  if (!json) return null
  try {
    const parsed = sessionStarterSchema.safeParse(JSON.parse(json))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
