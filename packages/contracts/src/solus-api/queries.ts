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
  projectId: workspaceIdSchema.optional(),
  sessionId: workspaceIdSchema.optional(),
  type: z.enum(['doc', 'slides', 'artifact']).optional(),
})
/** Content search over the works a caller may open, most relevant first. One bounded answer: no cursor. */
export const workspaceWorkSearchQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(500),
  type: z.enum(['doc', 'slides', 'artifact']).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10),
})
/** The most session ids one `listSessions` request may name. */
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
  /** Only chats, the sessions with no project, in every chat folder. */
  chats: z.enum(['true', 'false']).optional(),
  /** `list` (the default): the caller's session list. `all`: every session they may read,
   *  archived ones too, each marked with `listed`. `pinned` reads the caller's current pins. */
  scope: z.enum(['list', 'all', 'pinned']).default('list'),
  /** The sessions this session started. Without it, only top-level sessions are answered. */
  parentSessionId: workspaceIdSchema.optional(),
  /** Only these sessions, by id, comma separated: one read for many known sessions. */
  sessionIds: z.string().max(WORKSPACE_SESSION_IDS_MAX * 257).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*(,[A-Za-z0-9][A-Za-z0-9_.:-]*)*$/)
    .refine(value => value.split(',').length <= WORKSPACE_SESSION_IDS_MAX, `At most ${WORKSPACE_SESSION_IDS_MAX} session ids.`).optional(),
  ...page,
  projectId: workspaceIdSchema.optional(),
  /** One repository's sessions on every machine that ran them, by repository key (`github.com/acme/web`; project-model §1). */
  repositoryKey: z.string().min(1).max(512).optional(),
  provider: agentIdSchema.optional(),
  /** `created` (the default) pages by when a session started; `activity` by its last activity, so a
   *  client that lists the most recent sessions stops after its first pages. */
  order: z.enum(['created', 'activity']).optional(),
})
/** The sessions a caller may open that match a query (docs/plans/unified-search.md):
 *  every word in the session's name, its metadata or any of its messages. Paged by `offset`. */
export const workspaceSessionSearchQuerySchema = workspaceSessionPullRequestQuerySchema.extend({
  q: z.string().trim().min(1).max(500),
  /** One project root and its worktrees; omit to search every project. */
  projectRoot: z.string().max(4096).optional(),
  /** One repository's sessions on every machine that ran them, by repository key
   *  (project-model §1). Answered by the workspace service; a machine searches by `projectRoot`. */
  repositoryKey: z.string().min(1).max(512).optional(),
  provider: agentIdSchema.optional(),
  /** Only chats, the sessions with no project, in every chat folder. */
  chats: z.enum(['true', 'false']).optional(),
  /** Match names and metadata only; read no message. */
  namesOnly: z.enum(['true', 'false']).optional(),
  /** Only sessions last active at or after this instant (ms). */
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
/** A record's activity: its newest `limit` rows, oldest first. One bounded answer: no cursor. */
export const workspaceActivityQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
/** Activity that names the caller (mentions of them, shares with them) since `since`: the newest `limit` rows, oldest first. */
export const workspaceMyActivityQuerySchema = z.strictObject({
  since: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
/** The caller's notifications (plans/015-notifications-hub.md): one view, optionally one kind. */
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
