
import { z } from 'zod'
import { PRESENCE_COLOR_COUNT } from './presence'
import type { IssueProviderId } from './task-types'
import type { AgentId } from './types'
import { agentIdSchema } from './types'

export type UserId =
  | { kind: 'account'; accountId: string }
  | { kind: 'local'; localId: string }
  | { kind: 'guest'; guestId: string }

export interface User {
  id: UserId
  displayName: string
  email?: string
  avatarUrl?: string
}

export const forwardedMessageSchema = z.object({
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  author: z.string().optional(),
  assignment: z.string().optional(),
})
export type ForwardedMessage = z.infer<typeof forwardedMessageSchema>

export type Attribution =
  | { kind: 'user'; user: User }
  | { kind: 'agent'; sessionId: string; hostId?: string; provider?: AgentId; title?: string; forwarded?: ForwardedMessage; for?: User }
  | { kind: 'automation'; automationId: string; name?: string; for?: User }
  | { kind: 'service'; installationId: string; name: string; for?: User }
  | { kind: 'upstream'; provider: IssueProviderId }
  | { kind: 'system' }

export const userIdSchema: z.ZodType<UserId> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('account'), accountId: z.string().min(1) }),
  z.object({ kind: z.literal('local'), localId: z.string().min(1) }),
  z.object({ kind: z.literal('guest'), guestId: z.string().min(1) }),
])

export const userSchema: z.ZodType<User> = z.object({
  id: userIdSchema,
  displayName: z.string(),
  email: z.string().optional(),
  avatarUrl: z.string().optional(),
})

export const attributionSchema: z.ZodType<Attribution> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), user: userSchema }),
  z.object({
    kind: z.literal('agent'),
    sessionId: z.string(),
    hostId: z.string().optional(),
    provider: agentIdSchema.optional(),
    title: z.string().optional(),
    forwarded: forwardedMessageSchema.optional(),
    for: userSchema.optional(),
  }),
  z.object({ kind: z.literal('automation'), automationId: z.string(), name: z.string().optional(), for: userSchema.optional() }),
  z.object({ kind: z.literal('service'), installationId: z.string(), name: z.string(), for: userSchema.optional() }),
  z.object({ kind: z.literal('upstream'), provider: z.enum(['github', 'jira', 'linear']) }),
  z.object({ kind: z.literal('system') }),
])

const LOCAL_PREFIX = 'local:'
const GUEST_PREFIX = 'guest:'

export function sameUser(a: UserId, b: UserId): boolean {
  return userKey(a) === userKey(b)
}

export function userKey(id: UserId): string {
  switch (id.kind) {
    case 'account':
      return id.accountId
    case 'local':
      return `${LOCAL_PREFIX}${id.localId}`
    case 'guest':
      return `${GUEST_PREFIX}${id.guestId}`
  }
}

export function parseUserKey(key: string): UserId {
  if (key.startsWith(LOCAL_PREFIX)) return { kind: 'local', localId: key.slice(LOCAL_PREFIX.length) }
  if (key.startsWith(GUEST_PREFIX)) return { kind: 'guest', guestId: key.slice(GUEST_PREFIX.length) }
  return { kind: 'account', accountId: key }
}

export function userColorIndex(user: User): number {
  const key = userKey(user.id)
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) % PRESENCE_COLOR_COUNT
}

export function userInitials(user: User): string {
  const words = user.displayName.split(/[\s_\-.]+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase()
  return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase()
}

const UPSTREAM_NAMES = {
  github: 'GitHub',
  jira: 'Jira',
  linear: 'Linear',
} satisfies Record<Extract<Attribution, { kind: 'upstream' }>['provider'], string>

export function attributionLabel(attribution: Attribution): string {
  switch (attribution.kind) {
    case 'user': return attribution.user.displayName
    case 'agent': return attribution.title ?? 'Solus'
    case 'automation': return attribution.name ?? 'Automation'
    case 'service': return attribution.name
    case 'upstream': return UPSTREAM_NAMES[attribution.provider]
    case 'system': return 'Solus'
  }
}
