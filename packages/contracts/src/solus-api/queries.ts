import { z } from 'zod'
import { NOTIFICATION_PAGE_DEFAULT, NOTIFICATION_PAGE_MAX, notificationKindSchema, notificationViewSchema } from '../notifications'
import { workspaceIdSchema, workspaceWorkTypeSchema } from './schemas'
import { agentIdSchema } from '../types'

export const INSIGHT_MAX_WINDOW_MS = 31 * 24 * 60 * 60 * 1000
export const INSIGHT_DEFAULT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export const apiBooleanSchema = z.preprocess(
  (value: boolean | 'true' | 'false') => value === 'true' ? true : value === 'false' ? false : value,
  z.boolean(),
)
export const apiListSchema = <T extends z.ZodType>(item: T, max: number) => z.preprocess(
  (value: string | z.input<T>[]) => Array.isArray(value) ? value : value.split(','),
  z.array(item).min(1).max(max),
)
const datetime = z.iso.datetime({ offset: true })

export const pageLimitSchema = z.coerce.number<number | string>().int().min(1).max(200).default(50)
  .meta({ description: 'The largest number of items in the page. A page can have fewer items, also when there are more pages.' })
export const pageCursorSchema = z.string().min(1).max(2048).optional()
  .meta({ description: 'The `nextCursor` of the page before this one. Send the same filters with it.' })
const page = { limit: pageLimitSchema, cursor: pageCursorSchema }

export const workspacePageQuerySchema = z.strictObject(page)

const repositoryKey = z.string().min(1).max(512).optional().meta({ description: 'The repository, as `host/owner/repo` in lower case.' })
const provider = agentIdSchema.optional().meta({ description: 'The provider of the agent.' })
const place = z.literal('chat').optional().meta({ description: '`chat` gives only the sessions that have no project folder.' })

export const workspaceWorkQuerySchema = z.strictObject({
  ...page,
  cwd: z.string().min(1).max(4096).optional().meta({ description: 'Only the works that were made in this folder.' }),
  sessionId: workspaceIdSchema.optional().meta({ description: 'Only the works of this session.' }),
  type: workspaceWorkTypeSchema.optional(),
})
export const workspaceWorkSearchQuerySchema = z.strictObject({
  ...page,
  q: z.string().trim().min(1).max(500).meta({ description: 'The words to find in the title and the content.' }),
  type: workspaceWorkTypeSchema.optional(),
})

export const WORKSPACE_SESSION_IDS_MAX = 100
export const workspaceSessionIncludeSchema = z.enum(['earlierProviders', 'dismissedPullRequests'])
export const workspaceSessionGetQuerySchema = z.strictObject({
  include: apiListSchema(workspaceSessionIncludeSchema, workspaceSessionIncludeSchema.options.length).optional()
    .meta({ description: 'More fields to read. `earlierProviders` has the providers that ran the session before. `dismissedPullRequests` has the pull requests that a person removed.' }),
})
export const workspaceSessionTurnQuerySchema = z.strictObject({
  wake: z.literal('pull-request-ended').optional()
    .meta({ description: 'The turn reports the end of a pull request, so that pull request can still settle the session after the turn.' }),
})
export const workspaceSessionQuerySchema = workspaceSessionGetQuerySchema.extend({
  ...page,
  scope: z.enum(['list', 'all', 'pinned', 'archived']).default('list')
    .meta({ description: '`list` gives the sessions of the caller’s list. `all` also gives the archived and settled sessions. `pinned` gives the pinned sessions. `archived` gives the sessions that the caller archived.' }),
  home: z.literal('person').optional()
    .meta({ description: '`person` gives the copies of the caller’s personal sessions in Solus Cloud, not the sessions of the organization.' }),
  order: z.enum(['created', 'activity']).default('created').meta({ description: 'The time that sorts the list, newest first.' }),
  cwd: z.string().max(4096).optional().meta({ description: 'Only the sessions of this folder.' }),
  includeWorktrees: apiBooleanSchema.default(false).meta({ description: 'With `cwd`: also give the sessions in the worktrees of the folder.' }),
  repositoryKey, provider, place,
  includeChildren: apiBooleanSchema.optional().meta({ description: 'Include child sessions in the list. A parentSessionId filter still selects only its direct children.' }),
  parentSessionId: workspaceIdSchema.optional().meta({ description: 'Only the sessions that this session started.' }),
  sessionIds: apiListSchema(workspaceIdSchema, WORKSPACE_SESSION_IDS_MAX).optional().meta({ description: 'Only these sessions.' }),
  settledAfter: datetime.optional().meta({ description: 'With `scope=list`: leave out the sessions that the caller completed before this time. Snoozed, pinned, and shared sessions stay.' }),
})
export const workspaceSessionSearchQuerySchema = workspaceSessionGetQuerySchema.extend({
  ...page,
  q: z.string().trim().min(1).max(500).meta({ description: 'The words to find in the names and the messages.' }),
  namesOnly: apiBooleanSchema.default(false).meta({ description: 'Find the words only in the names, not in the messages.' }),
  projectRoot: z.string().max(4096).optional().meta({ description: 'Only the sessions of this project folder.' }),
  repositoryKey, provider, place,
  activeSince: datetime.optional().meta({ description: 'Only the sessions with activity at or after this time.' }),
})

export const workspaceInsightQuerySchema = z.strictObject({
  ...page,
  since: datetime.optional().meta({ description: 'The first start time, inclusive. The default is seven days before `until`.' }),
  until: datetime.optional().meta({ description: 'The last start time, exclusive. The default is now.' }),
  userId: workspaceIdSchema.optional(),
  hostId: workspaceIdSchema.optional(),
  sessionId: workspaceIdSchema.optional(),
  provider,
})

export const workspaceNotificationQuerySchema = z.strictObject({
  view: notificationViewSchema,
  kind: notificationKindSchema.optional().meta({ description: 'Only the notifications that have an event of this kind.' }),
  limit: z.coerce.number<number | string>().int().min(1).max(NOTIFICATION_PAGE_MAX).default(NOTIFICATION_PAGE_DEFAULT)
    .meta({ description: 'The largest number of items in the page.' }),
  cursor: pageCursorSchema,
})

export type WorkspaceNotificationQuery = z.input<typeof workspaceNotificationQuerySchema>
export type WorkspacePageQuery = z.input<typeof workspacePageQuerySchema>
export type WorkspaceWorkQuery = z.input<typeof workspaceWorkQuerySchema>
export type WorkspaceWorkSearchQuery = z.input<typeof workspaceWorkSearchQuerySchema>
export type WorkspaceSessionGetQuery = z.input<typeof workspaceSessionGetQuerySchema>
export type WorkspaceSessionTurn = z.input<typeof workspaceSessionTurnQuerySchema>
export type WorkspaceSessionQuery = z.input<typeof workspaceSessionQuerySchema>
export type WorkspaceSessionSearchQuery = z.input<typeof workspaceSessionSearchQuerySchema>
export type WorkspaceInsightQuery = z.input<typeof workspaceInsightQuerySchema>
