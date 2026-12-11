import { z } from 'zod'

export const SESSION_REPOSITORY_TOKEN_PATH = '/runner/session-repositories/token'
export const SESSION_REPOSITORY_HEAD_PATH = '/runner/session-repositories/head'
export const SESSION_CODE_URL_PATH = '/runner/session-repositories/code'
export const SESSION_CODE_OBJECT_PATH = '/runner/session-code'
export const SESSION_CODE_CHECKSUM_HEADER = 'x-amz-checksum-sha256'

export const sessionCloudScopeSchema = z.templateLiteral([
  z.enum(['person', 'organization']), ':', z.string().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/),
])
export type SessionCloudScope = z.infer<typeof sessionCloudScopeSchema>
export function parseSessionCloudScope(value: string): { kind: 'person' | 'organization'; id: string } | null {
  const result = sessionCloudScopeSchema.safeParse(value)
  if (!result.success) return null
  if (result.data.startsWith('person:')) return { kind: 'person', id: result.data.slice(7) }
  return { kind: 'organization', id: result.data.slice(13) }
}
export function formatSessionCloudScope(kind: 'person' | 'organization', id: string): SessionCloudScope {
  return sessionCloudScopeSchema.parse(`${kind}:${id}`)
}

const id = z.string().min(1).max(256)
const head = z.string().regex(/^[a-f0-9]{40}$/)
export const sessionRepositoryFactsSchema = z.strictObject({
  head: head.nullable(),
  syncedTurn: z.number().int().min(0),
  lastRunHostId: id.nullable(),
  runningHostId: id.nullable(),
})
export type SessionRepositoryFacts = z.infer<typeof sessionRepositoryFactsSchema>

export const sessionRepositoryRefusalSchema = z.strictObject({
  code: z.enum(['unauthorized', 'forbidden', 'no_repository', 'storage_unavailable', 'too_large', 'rate_limited', 'unavailable']),
})
export type SessionRepositoryRefusal = z.infer<typeof sessionRepositoryRefusalSchema>

export const sessionRepositoryTokenRequestSchema = z.strictObject({ hostId: id, sessionId: id, access: z.enum(['read', 'write']), format: z.literal(2) })
export type SessionRepositoryTokenRequest = z.infer<typeof sessionRepositoryTokenRequestSchema>
export const sessionRepositoryTokenResponseSchema = sessionRepositoryFactsSchema.extend({
  repository: z.string().regex(/^session-[a-f0-9]{48}$/),
  remote: z.url(),
  token: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
  storageScope: z.string().min(1),
  isPrivate: z.literal(true).optional(),
})
export type SessionRepositoryTokenResponse = z.infer<typeof sessionRepositoryTokenResponseSchema>

export const sessionCodeUrlRequestSchema = z.strictObject({
  hostId: id,
  sessionId: id.regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  access: z.enum(['read', 'write']),
})
export type SessionCodeUrlRequest = z.infer<typeof sessionCodeUrlRequestSchema>
export const sessionCodeUrlResponseSchema = z.strictObject({ url: z.string().min(1), expiresAt: z.iso.datetime({ offset: true }) })
export type SessionCodeUrlResponse = z.infer<typeof sessionCodeUrlResponseSchema>

export const sessionCodeObjectKeySchema = z.string()
  .regex(/^sessions\/(?:person|organization):[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*\/[a-f0-9]{64}$/)
export const sessionCodeObjectParamsSchema = z.object({ key: sessionCodeObjectKeySchema, token: z.string().min(1) })
export type SessionCodeObjectParams = z.infer<typeof sessionCodeObjectParamsSchema>
export const sessionCodeObjectRefusalSchema = z.strictObject({ code: z.enum(['forbidden', 'bad_digest', 'not_found']) })
export type SessionCodeObjectRefusal = z.infer<typeof sessionCodeObjectRefusalSchema>

export const sessionRepositoryHeadRequestSchema = z.discriminatedUnion('event', [
  z.strictObject({ hostId: id, sessionId: id, event: z.literal('running') }),
  z.strictObject({ hostId: id, sessionId: id, event: z.literal('idle') }),
  z.object({ hostId: id, sessionId: id, event: z.literal('pushed'), head, syncedTurn: z.number().int().min(1) }),
])
export type SessionRepositoryHeadRequest = z.infer<typeof sessionRepositoryHeadRequestSchema>
export const sessionRepositoryHeadResponseSchema = sessionRepositoryFactsSchema
export type SessionRepositoryHeadResponse = z.infer<typeof sessionRepositoryHeadResponseSchema>
export const sessionRepositoryHeadConflictSchema = z.strictObject({ head: head.nullable() })
export type SessionRepositoryHeadConflict = z.infer<typeof sessionRepositoryHeadConflictSchema>
export const sessionHeadChangedSchema = sessionRepositoryFactsSchema.extend({ sessionId: id })
export type SessionHeadChanged = z.infer<typeof sessionHeadChangedSchema>
export const sessionTurnDiffSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('available'), patch: z.string() }),
  z.object({ status: z.literal('too-large'), filesChanged: z.number().int().nonnegative(), additions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative() }),
  z.object({ status: z.literal('not-available') }),
]).meta({ description: 'The changes of one turn as a Git patch. A change that is too large has only its counts.' })
export type SessionTurnDiff = z.infer<typeof sessionTurnDiffSchema>

export const SESSION_DIVERGED = 'SESSION_DIVERGED' as const
export type SessionPromptRefusalCode = typeof SESSION_DIVERGED
