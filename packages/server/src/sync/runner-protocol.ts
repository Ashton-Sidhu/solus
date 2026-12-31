import { reasoningEffortSchema } from '@solus/contracts/reasoning-effort'
import { sessionExecutionSchema } from '@solus/contracts/session-execution'
import { z } from 'zod'
import { shareResourceSchema, shareRoleSchema } from '@solus/contracts/sharing'
import type { SessionRecordUpsert } from '@solus/contracts/types'
import { activitySchema } from '@solus/contracts/activity'
import { sessionPlaceSchema, sessionStarterSchema } from '@solus/contracts/session-starter'
import { sessionAttachedFolderSchema } from '@solus/contracts/projects'
import { agentIdSchema } from '@solus/contracts/types'
import type { SessionState, SessionView } from '@solus/contracts/session-state'

export const RUNNER_BATCH_BYTES = 8 * 1024 * 1024

const upsertFields = z.object({
  sessionId: z.string().min(1),
  provider: agentIdSchema,
  projectPath: z.string(),
  lastActivityAt: z.number(),
  projectRemote: z.string().nullable().optional(),
  runnerHostId: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  customTitle: z.string().nullable().optional(),
  status: z.enum(['idle', 'running', 'interrupted']).optional(),
  execution: sessionExecutionSchema.optional(),
  model: z.string().nullable().optional(),
  reasoningEffort: reasoningEffortSchema.nullable().optional(),
  parentSessionId: z.string().nullable().optional(),
  rootSessionId: z.string().nullable().optional(),
  createdAt: z.number().optional(),
  size: z.number().optional(),
  cwd: z.string().max(4096).nullable().optional(),
  slug: z.string().max(500).nullable().optional(),
  isWorktree: z.boolean().optional(),
  branch: z.string().max(256).nullable().optional(),
  projectRoot: z.string().max(4096).nullable().optional(),
  delegation: z.object({
    messageId: z.string().max(256),
    depth: z.number().int().nonnegative(),
    createdAt: z.number(),
  }).nullable().optional(),
  place: sessionPlaceSchema.nullable().optional(),
  startedBy: sessionStarterSchema.nullable().optional(),
  projectId: z.string().max(200).nullable().optional(),
  attachedFolders: z.array(sessionAttachedFolderSchema).max(512).optional(),
  admissionId: z.string().min(1).max(256).optional(),
  privateToOwner: z.boolean().optional(),
})

export const sessionRecordUpsertSchema: z.ZodType<SessionRecordUpsert> = upsertFields

export const sessionRecordUpsertWireSchema: z.ZodType<SessionRecordUpsert> = upsertFields
  .omit({ projectId: true })
  .extend({ codebaseId: z.string().max(200).nullable().optional() })
  .transform(({ codebaseId, ...record }) => (codebaseId === undefined ? record : { ...record, projectId: codebaseId }))

export type SessionRecordUpsertWire = Omit<SessionRecordUpsert, 'projectId'> & { codebaseId?: string | null }

export function wireRecordOf({ projectId, ...record }: SessionRecordUpsert): SessionRecordUpsertWire {
  return projectId === undefined ? record : { ...record, codebaseId: projectId }
}

const epochMs = z.number().int().min(0).nullable()
const sessionStateWireSchema: z.ZodType<SessionState> = z.object({
  autoSettleDisabledAt: z.number().int().optional(),
  settledAt: epochMs,
  settledBy: z.enum(['person', 'pull-request', 'issue', 'idle']).nullable(),
})
const sessionViewWireSchema: z.ZodType<SessionView> = z.object({
  pinOrderKey: z.string().max(256).optional(),
  activeOrderKey: z.string().max(256).optional(),
  settledAt: epochMs.default(null),
  archivedAt: epochMs,
  snoozedUntil: epochMs,
  snoozeNote: z.string().max(1000).nullable(),
  viewedAt: z.number().int().optional(),
})

export const personalSessionPayloadSchema = z.object({
  record: sessionRecordUpsertWireSchema,
  state: sessionStateWireSchema.nullable(),
  activeSince: epochMs.optional(),
  keptOpenAt: epochMs.optional(),
  view: sessionViewWireSchema.nullable(),
})
export type PersonalSessionPayload = z.infer<typeof personalSessionPayloadSchema>

export const DELIVERY_KINDS = ['session', 'personal-session', 'transcript', 'turn-diff', 'activity', 'shares', 'insights', 'webhooks'] as const
export const deliveryKindSchema = z.enum(DELIVERY_KINDS)
export type DeliveryKind = z.infer<typeof deliveryKindSchema>

export const transcriptMirrorPayloadSchema = z.union([
  z.object({ sessionId: z.string().min(1), position: z.number().int().nonnegative(), message: z.unknown() }),
  z.object({ sessionId: z.string().min(1), truncateFrom: z.number().int().nonnegative() }),
])
export type TranscriptMirrorPayload = z.infer<typeof transcriptMirrorPayloadSchema>

export const TURN_DIFF_PATCH_BYTES = 2 * 1024 * 1024

const lineCount = z.number().int().nonnegative()
export const turnDiffMirrorPayloadSchema = z.object({
  sessionId: z.string().min(1),
  turnIndex: z.number().int().nonnegative(),
  endedAt: z.number().int().nonnegative(),
  filesChanged: lineCount,
  additions: lineCount,
  deletions: lineCount,
  patch: z.string().max(TURN_DIFF_PATCH_BYTES).nullable(),
})
export type TurnDiffMirrorPayload = z.infer<typeof turnDiffMirrorPayloadSchema>

export const activityMirrorPayloadSchema = z.object({ activity: activitySchema })
export type ActivityMirrorPayload = z.infer<typeof activityMirrorPayloadSchema>

export const sharesMirrorPayloadSchema = z.object({
  resource: shareResourceSchema,
  rows: z.array(z.object({
    subjectKind: z.enum(['user', 'team', 'organization', 'everyone']),
    subjectId: z.string(),
    role: shareRoleSchema,
    linkSecretHash: z.string().nullable(),
    grantedByUserId: z.string(),
    createdAt: z.number(),
    actions: z.array(z.string()).max(32).nullable().optional(),
    expiresAt: z.number().nullable().optional(),
    grantedAt: z.number().nullable().optional(),
    grantedByName: z.string().max(200).nullable().optional(),
  })),
})
export type SharesMirrorPayload = z.infer<typeof sharesMirrorPayloadSchema>

const spanWireSchema = z.object({
  spanId: z.string().min(1),
  parentSpanId: z.string().optional(),
  traceId: z.string().min(1),
  kind: z.string().min(1),
  name: z.string(),
  service: z.string().min(1),
  sessionId: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  projectRoot: z.string().optional(),
  origin: z.string().optional(),
  userId: z.string().optional(),
  userEmail: z.string().optional(),
  organizationId: z.string().optional(),
  startedAt: z.number(),
  endedAt: z.number(),
  status: z.string().min(1),
  attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  texts: z.record(z.string().min(1).max(64), z.string()).optional(),
})
const logEventWireSchema = z.object({
  eventId: z.number().int(),
  traceId: z.string().min(1),
  spanId: z.string().min(1),
  occurredAt: z.number(),
  level: z.enum(['debug', 'info', 'warn', 'error']),
  name: z.string(),
  tag: z.string(),
  file: z.string(),
  attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
})
export const insightsMirrorPayloadSchema = z.object({ spans: z.array(z.object({ span: spanWireSchema, events: z.array(logEventWireSchema) })).min(1) })
export type InsightsMirrorPayload = z.infer<typeof insightsMirrorPayloadSchema>
