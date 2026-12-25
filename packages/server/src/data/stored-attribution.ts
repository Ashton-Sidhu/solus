import type { AgentId } from '@solus/contracts/types'
import { attributionSchema, parseUserKey, userKey, type Attribution, type User } from '@solus/contracts/user'
import { z } from 'zod'
import { getDb } from '../db'
import type { Db } from '../db/database'
import { account } from '../host/account'
import { currentHostUser, hostUser, hostUserKey, isHostUserKey } from '../host/host-user'
import { sessionOwner } from './links/resource-links'


export function attributionJson(attribution: Attribution): string {
  return JSON.stringify(attribution)
}

export function parseStoredAttribution(value: string | null): Attribution | null {
  if (!value?.startsWith('{')) return null
  try {
    const parsed = attributionSchema.safeParse(JSON.parse(value))
    return parsed.success ? followHostUser(parsed.data) : null
  } catch {
    return null
  }
}

export function hostAttribution(): Attribution {
  const user = hostUser()
  return user ? { kind: 'user', user } : { kind: 'system' }
}

export function userOfStoredKey(key: string, displayName: string): User {
  if (isHostUserKey(key)) return hostUser() ?? { id: parseUserKey(key), displayName }
  return { id: parseUserKey(key), displayName }
}

export function followHostUser(attribution: Attribution): Attribution {
  const settings = currentHostUser()
  if (!settings || account.current().kind === 'signed-out') return attribution
  const follow = (user: User): User => user.id.kind === 'local' && user.id.localId === settings.localId ? hostUser() ?? user : user
  if (attribution.kind === 'user') return { kind: 'user', user: follow(attribution.user) }
  if ((attribution.kind === 'agent' || attribution.kind === 'automation' || attribution.kind === 'service') && attribution.for) return { ...attribution, for: follow(attribution.for) }
  return attribution
}

export function agentAttribution(sessionId: string | null | undefined, provider?: AgentId): Attribution {
  const agent: Attribution = { kind: 'agent', sessionId: sessionId ?? '' }
  if (provider) agent.provider = provider
  return agent
}

const creatorRowSchema = z.object({ created_by: z.string() })

export async function actingPersonKey(by: Attribution, db: Db): Promise<string> {
  if (by.kind === 'user') return userKey(by.user.id)
  if ((by.kind === 'agent' || by.kind === 'automation' || by.kind === 'service') && by.for) return userKey(by.for.id)
  if (by.kind === 'agent') return (await sessionOwner(db, by.sessionId)) ?? hostUserKey()
  if (by.kind === 'automation') {
    const row = creatorRowSchema.nullish().parse(getDb().prepare('SELECT created_by FROM automations WHERE id = ?').get(by.automationId))
    return row?.created_by ?? hostUserKey()
  }
  return hostUserKey()
}
