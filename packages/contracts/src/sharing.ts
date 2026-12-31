
import { z } from 'zod'
import type { User } from './user'
import { hostRouteSchema } from './host-routes'
import { sessionActionLeafSchema, type SessionActionLeaf } from './permissions'

export const shareResourceKindSchema = z.enum(['session', 'work'])
export type ShareResourceKind = z.infer<typeof shareResourceKindSchema>

export const shareResourceSchema = z.object({
  kind: shareResourceKindSchema,
  id: z.string().min(1),
})
export type ShareResource = z.infer<typeof shareResourceSchema>

export const shareRoleSchema = z.enum(['viewer', 'commenter', 'editor', 'custom'])
export type ShareRole = z.infer<typeof shareRoleSchema>

export const resourceRoleSchema = z.enum(['none', 'custom', 'viewer', 'commenter', 'editor', 'owner'])
export type ResourceRole = z.infer<typeof resourceRoleSchema>

const RESOURCE_ROLE_RANK = { none: 0, custom: 1, viewer: 2, commenter: 3, editor: 4, owner: 5 } as const satisfies Record<ResourceRole, number>

const customActionsSchema = z.array(sessionActionLeafSchema).max(32)

export function resourceRoleAtLeast(role: ResourceRole, required: ResourceRole): boolean {
  return RESOURCE_ROLE_RANK[role] >= RESOURCE_ROLE_RANK[required]
}

export function higherResourceRole(a: ResourceRole, b: ResourceRole): ResourceRole {
  return RESOURCE_ROLE_RANK[a] >= RESOURCE_ROLE_RANK[b] ? a : b
}

export const LINK_LIFETIMES_MS = [60 * 60 * 1000, 24 * 60 * 60 * 1000, 7 * 24 * 60 * 60 * 1000] as const
export const DEFAULT_LINK_LIFETIME_MS = 24 * 60 * 60 * 1000
const linkLifetimeSchema = z.number().int().positive().max(366 * 24 * 60 * 60 * 1000).nullable()

export const shareNamedSubjectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), id: z.string().min(1) }),
  z.object({ kind: z.literal('team'), id: z.string().min(1) }),
  z.object({ kind: z.literal('organization'), id: z.string().min(1) }),
])
export type ShareNamedSubject = z.infer<typeof shareNamedSubjectSchema>

export const aclEntrySchema = z.object({
  subject: shareNamedSubjectSchema,
  role: shareRoleSchema,
  actions: customActionsSchema.optional(),
  grantedByUserId: z.string().min(1),
  createdAt: z.number(),
})
export type AclEntry = z.infer<typeof aclEntrySchema>

export const shareListSchema = z.object({
  resource: shareResourceSchema,
  ownerKey: z.string().min(1),
  entries: z.array(aclEntrySchema),
  callerRole: resourceRoleSchema,
  callerActions: customActionsSchema.optional(),
  link: z.object({
    role: shareRoleSchema,
    actions: customActionsSchema.optional(),
    expiresAt: z.number().nullable(),
    secret: z.string().min(1).optional(),
  }).nullable(),
})
export type ShareList = z.infer<typeof shareListSchema>

export const shareSummarySchema = z.object({
  named: z.number().int().min(0),
  organization: z.boolean(),
  link: z.object({ role: shareRoleSchema, expiresAt: z.number().nullable() }).nullable(),
})
export type ShareSummary = z.infer<typeof shareSummarySchema>

export const shareSetRequestSchema = z.object({
  resource: shareResourceSchema,
  entries: z.array(z.object({
    subject: shareNamedSubjectSchema,
    role: shareRoleSchema,
    actions: customActionsSchema.optional(),
  })).max(200),
  link: z.object({ role: shareRoleSchema.nullable(), actions: customActionsSchema.optional(), expiresInMs: linkLifetimeSchema.optional() }).optional(),
})
export type ShareSetRequest = z.infer<typeof shareSetRequestSchema>

export const shareSetLinkRequestSchema = z.object({
  resource: shareResourceSchema,
  role: shareRoleSchema.nullable(),
  actions: customActionsSchema.optional(),
  expiresInMs: linkLifetimeSchema.optional(),
  regenerate: z.boolean().optional(),
  linkId: z.string().min(1).optional(),
}).refine((request) => request.linkId === undefined || request.role === null, { message: 'linkId names the link to end' })
export type ShareSetLinkRequest = z.infer<typeof shareSetLinkRequestSchema>

export const shareLinkSchema = z.object({
  role: shareRoleSchema,
  actions: customActionsSchema.optional(),
  expiresAt: z.number().nullable(),
  secret: z.string().min(1),
})
export type ShareLink = z.infer<typeof shareLinkSchema>

export interface SharedSessionLink {
  sessionId: string
  title: string | null
  /** Names this link and not the session, so a stale row cannot end the link that replaced it. */
  linkId: string
  role: ShareRole
  actions?: SessionActionLeaf[]
  expiresAt: number | null
}

export interface SharedSessionLinks {
  links: SharedSessionLink[]
  /** Time until the next link in the list expires, by the host's clock. */
  nextEndInMs: number | null
}

export interface ShareChangedEvent {
  resource: ShareResource
  changedBy?: User
  removedUserIds: string[]
}

export type GuestLinkResource = ShareResource & { kind: 'work' | 'session' }

export function isGuestLinkResource(resource: ShareResource): resource is GuestLinkResource {
  return resource.kind === 'work' || resource.kind === 'session'
}

export interface GuestLink {
  resource: GuestLinkResource
  secret: string
}

const SHARE_PATHS = { work: 'w', session: 's' } as const

export function cloudShareUrl(origin: string, resource: GuestLinkResource, secret: string): string {
  return `${origin.replace(/\/$/, '')}/${SHARE_PATHS[resource.kind]}/${encodeURIComponent(resource.id)}#${secret}`
}

export function parseCloudShareLink(pathname: string, hash: string): GuestLink | null {
  const path = /^\/(w|s)\/([A-Za-z0-9_-]+)\/?$/.exec(pathname)
  const secret = /^#([A-Za-z0-9_-]{32,256})$/.exec(hash)
  if (!path || !secret) return null
  const kind = path[1] === 'w' ? 'work' : 'session'
  return { resource: { kind, id: path[2]! }, secret: secret[1]! }
}

export const shareLinkRequestSchema = z.object({ shareSecret: z.string().min(1).max(256) })

export const SHARE_LINK_UNKNOWN = 'SHARE_LINK_UNKNOWN'

export const shareLinkVisitorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('member'), role: resourceRoleSchema, actions: customActionsSchema.optional() }),
  z.object({ kind: z.literal('guest'), role: shareRoleSchema, actions: customActionsSchema.optional() }),
])
export type ShareLinkVisitor = z.infer<typeof shareLinkVisitorSchema>

export const shareLinkTargetSchema = z.object({
  resource: shareResourceSchema,
  organizationId: z.string().min(1),
  opensAs: shareLinkVisitorSchema,
  host: z.object({ hostId: z.string().min(1), routes: z.array(hostRouteSchema) }).nullable(),
})
export type ShareLinkTarget = z.infer<typeof shareLinkTargetSchema>

export const shareDialogLogSchema = z.object({
  event: z.enum([
    'share_dialog_open_requested',
    'share_dialog_open_skipped_busy',
    'share_dialog_open_failed',
    'share_dialog_target_set',
    'share_dialog_shown',
    'share_dialog_import_failed',
    'share_dialog_render_failed',
  ]),
  serverId: z.string().optional(),
  resourceKind: shareResourceKindSchema.optional(),
  resourceId: z.string().optional(),
  error: z.string().optional(),
})
export type ShareDialogLog = z.infer<typeof shareDialogLogSchema>
