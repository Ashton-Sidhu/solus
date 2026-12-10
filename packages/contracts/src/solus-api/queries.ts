import { z } from 'zod'
import { NOTIFICATION_KINDS } from '../notification-hub'
import { workspaceIdSchema } from './schemas'
import { agentIdSchema } from '../types'

export const WORKSPACE_TOKEN_TTL_MS = 8 * 60 * 60 * 1000
export const INSIGHT_MAX_WINDOW_MS = 31 * 24 * 60 * 60 * 1000
export const INSIGHT_DEFAULT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

const page = {
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).max(2048).optional(),
}
export const workspacePageQuerySchema = z.strictObject(page)
export const workspaceWorkQuerySchema = z.strictObject({
  ...page,
  projectKey: z.string().min(1).max(4096).optional(),
  sessionId: workspaceIdSchema.optional(),
  type: z.enum(['doc', 'slides', 'artifact']).optional(),
})
export const workspaceWorkSearchQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(500),
  type: z.enum(['doc', 'slides', 'artifact']).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10),
})
export const WORKSPACE_SESSION_IDS_MAX = 100
export const workspaceSessionPullRequestQuerySchema = z.strictObject({
  includePullRequestDismissals: z.literal('true').optional(),
})
export const workspaceSessionGetQuerySchema = workspaceSessionPullRequestQuerySchema.extend({
  includeProviderHistory: z.literal('true').optional(),
})
export const workspaceSessionQuerySchema = workspaceSessionGetQuerySchema.extend({
  projectPath: z.string().max(4096).optional(),
  includeWorktrees: z.enum(['true', 'false']).optional(),
  chats: z.enum(['true', 'false']).optional(),
  scope: z.enum(['list', 'all', 'pinned']).default('list'),
  home: z.literal('person').optional(),
  parentSessionId: workspaceIdSchema.optional(),
  sessionIds: z.string().max(WORKSPACE_SESSION_IDS_MAX * 257).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*(,[A-Za-z0-9][A-Za-z0-9_.:-]*)*$/)
    .refine(value => value.split(',').length <= WORKSPACE_SESSION_IDS_MAX, `At most ${WORKSPACE_SESSION_IDS_MAX} session ids.`).optional(),
  ...page,
  repositoryKey: z.string().min(1).max(512).optional(),
  provider: agentIdSchema.optional(),
  order: z.enum(['created', 'activity']).optional(),
})
export const workspaceSessionSearchQuerySchema = workspaceSessionPullRequestQuerySchema.extend({
  q: z.string().trim().min(1).max(500),
  projectRoot: z.string().max(4096).optional(),
  repositoryKey: z.string().min(1).max(512).optional(),
  provider: agentIdSchema.optional(),
  chats: z.enum(['true', 'false']).optional(),
  namesOnly: z.enum(['true', 'false']).optional(),
  activeSince: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0),
})
export const workspaceInsightQuerySchema = z.strictObject({
  ...page,
  since: z.iso.datetime({ offset: true }).optional(),
  until: z.iso.datetime({ offset: true }).optional(),
  userId: workspaceIdSchema.optional(),
  hostId: workspaceIdSchema.optional(),
  sessionId: workspaceIdSchema.optional(),
  provider: agentIdSchema.optional(),
})
export const workspaceActivityQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
export const workspaceMyActivityQuerySchema = z.strictObject({
  since: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
export const workspaceNotificationQuerySchema = z.strictObject({
  view: z.enum(['unread', 'all', 'archived']).default('all'),
  kind: z.enum(NOTIFICATION_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(2048).optional(),
})
export type WorkspaceNotificationQuery = z.input<typeof workspaceNotificationQuerySchema>
export type WorkspacePageQuery = z.infer<typeof workspacePageQuerySchema>
export type WorkspaceWorkQuery = z.infer<typeof workspaceWorkQuerySchema>
export type WorkspaceWorkSearchQuery = z.input<typeof workspaceWorkSearchQuerySchema>
export type WorkspaceSessionQuery = z.infer<typeof workspaceSessionQuerySchema>
export type WorkspaceSessionSearchQuery = z.input<typeof workspaceSessionSearchQuerySchema>
export type WorkspaceInsightQuery = z.infer<typeof workspaceInsightQuerySchema>
export type WorkspaceActivityQuery = z.input<typeof workspaceActivityQuerySchema>
export type WorkspaceMyActivityQuery = z.input<typeof workspaceMyActivityQuerySchema>
