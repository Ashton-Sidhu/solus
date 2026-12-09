import { sql, type SQL } from 'drizzle-orm'
import { higherResourceRole, shareResourceKindSchema, type ResourceRole, type ShareResourceKind, type ShareRole } from '@solus/contracts/sharing'
import type { ResourceKind, ResourceStanding, SessionActionLeaf } from '@solus/contracts/permissions'
import { ownerKeyOf, type Actor } from './actor'
import { isAnyOrganization, isHostAdmin, isHostOwner, recordScopeOf, scopeAdmits, type RecordScope } from './principal'
import { aclEntry } from '../sharing/schema'



export interface AccessResource {
  kind: ResourceKind
  id: string
}

const PERSONAL: ReadonlySet<ResourceKind> = new Set(['integration', 'notification', 'browserProfile'])

function isShareable(kind: ResourceKind): kind is ShareResourceKind {
  return shareResourceKindSchema.safeParse(kind).success
}

export interface AclEntry {
  subjectKind: 'user' | 'team' | 'organization' | 'everyone'
  subjectId: string
  role: ShareRole
  organizationId: string
  linkSecretHash: string | null
  actions: readonly SessionActionLeaf[] | null
  expiresAt: number | null
}

export interface ResourceRow {
  kind: ResourceKind
  id: string
  organizationId: string
  ownerKey: string
  acl: readonly AclEntry[]
}

function entryNames(actor: Actor, resource: Pick<ResourceRow, 'kind' | 'id'>, entry: AclEntry, now: number): boolean {
  const principal = actor.principal
  if (entry.expiresAt !== null && entry.expiresAt <= now) return false
  switch (entry.subjectKind) {
    case 'user': return entry.subjectId === ownerKeyOf(actor)
    case 'team': return principal.kind === 'org-member' && principal.teamIds.includes(entry.subjectId)
    case 'organization': return principal.kind === 'org-member' && entry.subjectId === principal.organizationId
    case 'everyone': {
      if (principal.kind !== 'guest') return false
      const bound = principal.share.resource
      return bound.kind === resource.kind && bound.id === resource.id && entry.linkSecretHash === principal.share.linkSecretHash
    }
  }
}

export function standingOf(actor: Actor, resource: ResourceRow, now = Date.now()): ResourceStanding {
  const principal = actor.principal
  if (principal.kind === 'system') return { role: 'owner' }
  if (principal.kind === 'runner') return { role: 'none' }
  const scope = recordScopeOf(principal)
  if (!scopeAdmits(scope, resource.organizationId)) return { role: 'none' }
  if (resource.ownerKey === ownerKeyOf(actor)) return { role: 'owner' }
  if (PERSONAL.has(resource.kind)) return { role: 'none' }
  if (isHostOwner(principal)) return { role: 'owner' }
  let role: ResourceRole = isHostAdmin(principal) ? 'editor' : 'none'
  const actions = new Set<SessionActionLeaf>()
  for (const entry of resource.acl) {
    if (!scopeAdmits(scope, entry.organizationId) || !entryNames(actor, resource, entry, now)) continue
    role = higherResourceRole(role, entry.role)
    for (const action of entry.actions ?? []) actions.add(action)
  }
  return actions.size ? { role, actions: [...actions] } : { role }
}

export function roleOf(actor: Actor, resource: ResourceRow, now = Date.now()): ResourceRole {
  return standingOf(actor, resource, now).role
}

export function roleThroughSession(sessionRole: ResourceRole): ResourceRole {
  return sessionRole === 'custom' ? 'viewer' : sessionRole
}

export interface ResourceColumns {
  id: SQL
  organization: SQL
  owner: SQL
}

function inScope(scope: RecordScope, column: SQL): SQL {
  return isAnyOrganization(scope) ? sql`1 = 1` : sql`${column} = ${scope}`
}

function namingClause(actor: Actor, kind: ResourceKind, id: SQL, now: number): SQL {
  const principal = actor.principal
  const person = ownerKeyOf(actor)
  const clauses: SQL[] = []
  if (person !== null) clauses.push(sql`(acl.subject_kind = 'user' AND acl.subject_id = ${person})`)
  if (principal.kind === 'org-member') {
    if (principal.teamIds.length) clauses.push(sql`(acl.subject_kind = 'team' AND acl.subject_id IN (${sql.join(principal.teamIds.map((teamId) => sql`${teamId}`), sql`, `)}))`)
    clauses.push(sql`(acl.subject_kind = 'organization' AND acl.subject_id = ${principal.organizationId})`)
  }
  if (principal.kind === 'guest') {
    const bound = principal.share.resource
    if (bound.kind === kind) {
      clauses.push(sql`(acl.subject_kind = 'everyone' AND acl.link_secret_hash = ${principal.share.linkSecretHash} AND ${id} = ${bound.id}
        AND (acl.expires_at IS NULL OR acl.expires_at > ${now}))`)
    }
  }
  return clauses.length ? sql`(${sql.join(clauses, sql` OR `)})` : sql`1 = 0`
}

export function visibleTo(actor: Actor, kind: ResourceKind, columns: ResourceColumns, now = Date.now(), action?: SessionActionLeaf): SQL {
  const principal = actor.principal
  if (principal.kind === 'system') return sql`1 = 1`
  if (principal.kind === 'runner') return sql`1 = 0`
  const scope = recordScopeOf(principal)
  const person = ownerKeyOf(actor)
  const owned = person === null ? sql`1 = 0` : sql`${columns.owner} = ${person}`
  if (PERSONAL.has(kind)) return sql`(${inScope(scope, columns.organization)} AND ${owned})`
  if (isHostAdmin(principal)) return inScope(scope, columns.organization)
  if (!isShareable(kind)) return sql`(${inScope(scope, columns.organization)} AND ${owned})`
  const named = sql`EXISTS (SELECT 1 FROM ${aclEntry} AS acl
    WHERE acl.resource_kind = ${kind} AND acl.resource_id = ${columns.id}
      AND ${inScope(scope, sql`acl.organization_id`)} AND ${namingClause(actor, kind, columns.id, now)}
      AND ${action ? sql`(acl.role <> 'custom' OR acl.actions LIKE ${`%"${action}"%`})` : sql`1 = 1`})`
  return sql`(${inScope(scope, columns.organization)} AND (${owned} OR ${named}))`
}
