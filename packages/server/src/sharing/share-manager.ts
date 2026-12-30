import { afterDatabaseCommit } from '../db/database'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import {
  DEFAULT_LINK_LIFETIME_MS,
  higherResourceRole,
  resourceRoleAtLeast,
  shareNamedSubjectSchema,
  shareResourceKindSchema,
  shareRoleSchema,
  type ResourceRole,
  type SharedSessionLink,
  type SharedSessionLinks,
  type ShareChangedEvent,
  type ShareLink,
  type ShareList,
  type ShareNamedSubject,
  type ShareResource,
  type ShareResourceKind,
  type ShareRole,
  type ShareSetLinkRequest,
  type ShareSetRequest,
  type ShareSummary,
} from '@solus/contracts/sharing'
import { subjectKey } from '@solus/contracts/notifications'
import { sessionActionLeafSchema, type ResourceStanding, type SessionActionLeaf } from '@solus/contracts/permissions'
import { DEFAULT_LINK_ACTIONS, LINK_ACTIONS, customRoleActions, linkRoleActions } from '@solus/contracts/shareable-actions'
import type { Db } from '../db/database'
import { createLogger } from '../logger'
import { isAnyOrganization, isHostOwner, isOrganizationSpace, organizationForNew, recordScopeOf, type Principal } from '../admission/principal'
import { actorFor, ownerKeyOf, type Actor } from '../admission/actor'
import { roleOf, roleThroughSession, standingOf, type AccessResource, type AclEntry } from '../admission/access'
import { aclEntry } from './schema'
import { cloudKeyOf, hostKeyOf, hostUserKey, keyForReader } from '../host/host-user'
import { LOCAL_ORGANIZATION_ID } from '../admission/principal'
import { session } from '../data/sessions/schema'
import { claimSessionOwner, machineSessionHome, type SessionHome } from '../data/sessions/session-identity'
import { works } from '../data/works/schema'
import { sessionIdsOfWorks } from '../data/works/session-access'
import { automationHomeOf } from '../data/automations/automations-store'
import { notifications } from '../data/notifications/schema'
import { announceNotifications, notify, resolve } from '../data/notifications/store'
import { hostAttribution } from '../data/stored-attribution'
import { webhooks } from '../data/webhooks/schema'
import type { SharesMirrorPayload } from '../sync/runner-protocol'

const log = createLogger('main', 'share-manager')


const RESOURCE_TABLES = {
  session: { table: session, id: sql`session_id`, owner: sql`created_by` },
  work: { table: works, id: sql`id`, owner: sql`created_by` },
} as const satisfies Record<ShareResourceKind, { table: unknown; id: SQL; owner: SQL }>

const entryRowSchema = z.object({
  id: z.string(),
  organization_id: z.string(),
  resource_kind: z.enum(['session', 'work']),
  resource_id: z.string(),
  subject_kind: z.enum(['user', 'team', 'organization', 'everyone']),
  subject_id: z.string(),
  role: shareRoleSchema,
  link_secret_hash: z.string().nullable(),
  link_secret: z.string().nullable(),
  actions: z.string().nullable(),
  expires_at: z.number().nullable(),
  created_by: z.string(),
  created_at: z.number(),
  granted_at: z.number().nullable(),
  granted_by_name: z.string().nullable(),
})
type EntryRow = z.infer<typeof entryRowSchema>

function leavesOf(values: readonly string[], context: { resourceId: string }): SessionActionLeaf[] {
  const leaves: SessionActionLeaf[] = []
  for (const value of values) {
    const leaf = sessionActionLeafSchema.safeParse(value)
    if (leaf.success) leaves.push(leaf.data)
    else log.warn('acl_actions_unknown', { resourceId: context.resourceId, action: value })
  }
  return leaves
}

function newlyGrantedPeople(before: ReadonlyMap<string, Pick<EntryRow, 'granted_at'>>, after: readonly Pick<EntryRow, 'subject_kind' | 'subject_id' | 'granted_at'>[]): string[] {
  return after
    .filter((row) => row.subject_kind === 'user' && row.granted_at !== null && row.granted_at !== before.get(`user:${row.subject_id}`)?.granted_at)
    .map((row) => row.subject_id)
}

async function changeRole(db: Db, row: EntryRow, next: Pick<EntryRow, 'role' | 'actions'>, grant: Pick<EntryRow, 'granted_at' | 'created_by' | 'granted_by_name'>): Promise<EntryRow> {
  if (!resourceRoleAtLeast(row.role, next.role)) {
    await db.run(sql`UPDATE ${aclEntry} SET role = ${next.role}, actions = ${next.actions}, granted_at = ${grant.granted_at}, created_by = ${grant.created_by}, granted_by_name = ${grant.granted_by_name} WHERE id = ${row.id}`)
    return { ...row, ...next, ...grant }
  }
  if (row.role !== next.role || row.actions !== next.actions) await db.run(sql`UPDATE ${aclEntry} SET role = ${next.role}, actions = ${next.actions} WHERE id = ${row.id}`)
  return { ...row, ...next }
}

function actionsOf(row: Pick<EntryRow, 'role' | 'actions' | 'resource_id'>): SessionActionLeaf[] | null {
  if (row.role !== 'custom' || !row.actions) return null
  const parsed = z.array(z.string()).safeParse(JSON.parse(row.actions))
  return parsed.success ? leavesOf(parsed.data, { resourceId: row.resource_id }) : []
}


interface StoredRole {
  role: ShareRole
  actions: string | null
}

interface RequestedRole {
  role: ShareRole
  actions?: readonly SessionActionLeaf[]
}

function linkRole(resource: ShareResource, role: ShareRole, actions: readonly SessionActionLeaf[] | undefined): RequestedRole {
  if (resource.kind !== 'session') return { role, actions }
  if (role === 'editor') return { role: 'custom', actions: LINK_ACTIONS }
  if (role === 'custom') return { role, actions: linkRoleActions(actions ?? DEFAULT_LINK_ACTIONS) }
  return { role }
}

function storedRole(resource: ShareResource, role: ShareRole, actions: readonly SessionActionLeaf[] | undefined): StoredRole {
  if (role !== 'custom') return { role, actions: null }
  if (resource.kind !== 'session') throw new ShareAccessError('FORBIDDEN', 'Only a session can have a custom role')
  return { role, actions: JSON.stringify(customRoleActions(actions ?? DEFAULT_LINK_ACTIONS)) }
}

function presetCovering(role: ShareRole, actions: readonly SessionActionLeaf[] | null): Exclude<ShareRole, 'custom'> {
  if (role !== 'custom') return role
  return actions?.some((leaf) => leaf.startsWith('drive.')) ? 'editor' : 'viewer'
}

const homeRowSchema = z.object({ owner: z.string(), organization_id: z.string() })
const openedLinkRowSchema = entryRowSchema.extend({
  home_owner: z.string().nullable(),
  home_organization_id: z.string().nullable(),
  runner_host_id: z.string().nullable(),
})
const sharedSessionRowSchema = entryRowSchema.extend({
  home_owner: z.string().nullable(),
  home_organization_id: z.string().nullable(),
  session_title: z.string().nullable(),
})
const accessRowSchema = z.object({ id: z.string(), owner: z.string(), organization_id: z.string() })

function aclEntryOf(row: EntryRow): AclEntry {
  return {
    subjectKind: row.subject_kind, subjectId: row.subject_id, role: row.role, organizationId: row.organization_id,
    linkSecretHash: row.link_secret_hash, actions: actionsOf(row), expiresAt: row.expires_at,
  }
}

function standingFields(standing: ResourceStanding): ResourceStanding {
  return standing.actions?.length ? { role: standing.role, actions: standing.actions } : { role: standing.role }
}

interface ResourceAccess {
  resource: ShareResource
  home: SessionHome | null
  entries: EntryRow[]
}

type RecordedAccess = ResourceAccess & { home: SessionHome }

function withHome(access: ResourceAccess): RecordedAccess {
  const { home } = access
  if (!home) throw new ShareAccessError('NOT_FOUND', `This ${access.resource.kind} is not on this host`)
  return { ...access, home }
}

function linkRowOf(access: ResourceAccess): EntryRow | undefined {
  return access.entries.find((row) => row.subject_kind === 'everyone')
}

function byCreation(a: EntryRow, b: EntryRow): number {
  return a.created_at - b.created_at || a.id.localeCompare(b.id)
}

export class ShareAccessError extends Error {
  constructor(readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'NOT_SHARED' | 'LINK_REPLACED' | 'HOST_NOT_LINKED', message: string) {
    super(message)
    this.name = 'ShareAccessError'
  }
}

export interface OpenedLink {
  share: ResolvedLinkShare
  runnerHostId: string | null
  standingOf(principal: Principal): ResourceStanding
}

export interface ResolvedLinkShare {
  organizationId: string
  resource: ShareResource
  role: ShareRole
  actions?: readonly SessionActionLeaf[]
  expiresAt: number | null
  sharedByUserId: string
  linkSecretHash: string
}

export interface ShareChange extends ShareChangedEvent {
  organizationId: string
  organizationSharedBy?: Actor
  guestsRevoked: boolean
  linkExpiry?: { linkSecretHash: string; expiresAt: number }
}

export interface ShareManagerDeps {
  db: Db
  sessionExists?: (sessionId: string) => boolean
  assignOrganization?: (resource: ShareResource, organizationId: string) => Promise<string | null>
  membersReachable?: () => boolean
  now?: () => number
}

export const MEMBERS_CANNOT_REACH = 'Sign in to Solus Cloud in the desktop app on this computer to share with organization members.'

export function hashLinkSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}


export class ShareManager {
  private readonly listeners = new Set<(change: ShareChange) => void>()

  constructor(private readonly deps: ShareManagerDeps) {}

  onChanged(listener: (change: ShareChange) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }


  async homeOf(resource: ShareResource): Promise<SessionHome | null> {
    const { table, id, owner } = RESOURCE_TABLES[resource.kind]
    const row = homeRowSchema.nullish().parse(await this.deps.db.get(sql`
      SELECT ${owner} AS owner, organization_id FROM ${table} WHERE ${id} = ${resource.id}
    `))
    return this.homeFrom(resource, row ?? null)
  }

  private homeFrom(resource: ShareResource, row: z.infer<typeof homeRowSchema> | null): SessionHome | null {
    if (row) return { ownerKey: row.owner, organizationId: row.organization_id }
    if (resource.kind !== 'session') return null
    return this.deps.sessionExists?.(resource.id) ? machineSessionHome() : null
  }

  async accessOf(principal: Principal, kind: ShareResourceKind, ids: readonly string[]): Promise<Map<string, { ownerKey: string; share: ShareSummary } & ResourceStanding>> {
    if (ids.length === 0) return new Map()
    if (ids.length > 201) throw new Error('Role reads require a bounded resource page.')
    const { table, id, owner } = RESOURCE_TABLES[kind]
    const listed = sql.join(ids.map((value) => sql`${value}`), sql`, `)
    const [rows, entries] = await Promise.all([
      this.deps.db.all(sql`
        SELECT ${id} AS id, ${owner} AS owner, organization_id FROM ${table} WHERE ${id} IN (${listed})
      `).then((found) => accessRowSchema.array().parse(found)),
      this.deps.db.all(sql`
        SELECT * FROM ${aclEntry} WHERE resource_kind = ${kind} AND resource_id IN (${listed})
      `).then((found) => entryRowSchema.array().parse(found)),
    ])
    const actor = actorFor(principal)
    const isOwnerReading = isHostOwner(principal)
    const standings = new Map(rows.map((row) => {
      const own = entries.filter((entry) => entry.resource_id === row.id)
      return [row.id, {
        ownerKey: keyForReader(row.owner, isOwnerReading),
        ...standingFields(standingOf(actor, {
          kind, id: row.id, organizationId: row.organization_id, ownerKey: row.owner,
          acl: own.map(aclEntryOf),
        })),
        share: this.summaryOf(own),
      }]
    }))
    if (kind !== 'work') return standings
    const raised = await this.withSessionRoles(principal, standings)
    for (const [id, entry] of standings) entry.role = raised.get(id)?.role ?? entry.role
    return standings
  }

  private summaryOf(entries: readonly EntryRow[]): ShareSummary {
    const link = entries.find((entry) => entry.subject_kind === 'everyone')
    return {
      named: entries.filter((entry) => entry.subject_kind === 'user' || entry.subject_kind === 'team').length,
      organization: entries.some((entry) => entry.subject_kind === 'organization'),
      link: link && !this.expired(link) ? { role: link.role, expiresAt: link.expires_at } : null,
    }
  }

  private async insertOrganizationEntry(db: Db, resource: ShareResource, organizationId: string, grantedBy: string): Promise<void> {
    await db.run(sql`
      INSERT INTO ${aclEntry} (id, resource_kind, resource_id, subject_kind, subject_id, role, link_secret_hash, created_by, created_at, organization_id)
      VALUES (${randomUUID()}, ${resource.kind}, ${resource.id}, 'organization', ${organizationId}, 'editor', NULL, ${grantedBy}, ${this.now()}, ${organizationId})
      ON CONFLICT DO NOTHING
    `)
  }

  async claimSession(sessionId: string, principal: Principal, options: { shareWithOrganization?: boolean } = {}): Promise<void> {
    const ownerKey = ownerKeyOf(actorFor(principal))
    if (!ownerKey || principal.kind === 'guest') return
    const claimed = await claimSessionOwner(sessionId, { ownerKey, organizationId: organizationForNew(principal) })
    if (claimed && options.shareWithOrganization !== false && isOrganizationSpace(principal)) {
      await this.insertOrganizationEntry(this.deps.db, { kind: 'session', id: sessionId }, principal.organizationId, ownerKey)
    }
  }

  async shareWithOrganization(resource: ShareResource, principal: Principal): Promise<void> {
    const ownerKey = ownerKeyOf(actorFor(principal))
    if (!ownerKey || !isOrganizationSpace(principal)) return
    if ((await this.homeOf(resource))?.ownerKey !== ownerKey) return
    await this.insertOrganizationEntry(this.deps.db, resource, principal.organizationId, ownerKey)
  }

  async shareRunnerWrite(resource: ShareResource, runner: Extract<Principal, { kind: 'runner' }>, ownerKey: string): Promise<void> {
    await this.insertOrganizationEntry(this.deps.db, resource, runner.organizationId, ownerKey)
  }

  async adoptForOrganization(resource: ShareResource, organizationId: string, ownerKey: string, options: { shareWithOrganization: boolean }): Promise<void> {
    const home = await this.homeOf(resource)
    if (home && home.organizationId !== LOCAL_ORGANIZATION_ID && home.organizationId !== organizationId) return
    await this.deps.db.transaction(async (db) => {
      await db.run(sql`
        DELETE FROM ${aclEntry}
        WHERE resource_kind = ${resource.kind} AND resource_id = ${resource.id} AND subject_kind = 'user' AND subject_id = ${ownerKey}
      `)
      if (options.shareWithOrganization) await this.insertOrganizationEntry(db, resource, organizationId, ownerKey)
    })
  }


  async roleFor(principal: Principal, resource: AccessResource): Promise<ResourceRole> {
    return (await this.standingFor(principal, resource)).role
  }

  async standingFor(principal: Principal, resource: AccessResource): Promise<ResourceStanding> {
    const kind = shareResourceKindSchema.safeParse(resource.kind)
    if (!kind.success) return { role: await this.ownedRoleFor(principal, resource) }
    if (kind.data !== 'work') return this.standingIn(principal, await this.access({ kind: kind.data, id: resource.id }))
    const [access, sessionsOf] = await Promise.all([this.access({ kind: 'work', id: resource.id }), sessionIdsOfWorks(this.deps.db, [resource.id])])
    const standing = this.standingIn(principal, access)
    return (await this.withSessionRoles(principal, new Map([[resource.id, standing]]), sessionsOf)).get(resource.id) ?? standing
  }

  private async withSessionRoles(
    principal: Principal,
    standings: Map<string, ResourceStanding>,
    sessionsOf?: Map<string, string[]>,
  ): Promise<Map<string, ResourceStanding>> {
    sessionsOf ??= await sessionIdsOfWorks(this.deps.db, [...standings.keys()])
    const sessionIds = [...new Set([...sessionsOf.values()].flat())]
    const sessionStandings = new Map<string, ResourceStanding>()
    for (let start = 0; start < sessionIds.length; start += 200) {
      for (const [id, entry] of await this.accessOf(principal, 'session', sessionIds.slice(start, start + 200))) sessionStandings.set(id, entry)
    }
    const raised = new Map<string, ResourceStanding>()
    for (const [workId, standing] of standings) {
      let role = standing.role
      for (const sessionId of sessionsOf.get(workId) ?? []) {
        const session = sessionStandings.get(sessionId)
        if (session) role = higherResourceRole(role, roleThroughSession(session.role))
      }
      raised.set(workId, { ...standing, role })
    }
    return raised
  }

  private async ownedRoleFor(principal: Principal, resource: AccessResource): Promise<ResourceRole> {
    const home = await this.ownedHomeOf(resource)
    if (!home) return principal.kind === 'system' ? 'owner' : 'none'
    return roleOf(actorFor(principal), { kind: resource.kind, id: resource.id, organizationId: home.organizationId, ownerKey: home.ownerKey, acl: [] })
  }

  private async ownedHomeOf(resource: AccessResource): Promise<SessionHome | null> {
    switch (resource.kind) {
      case 'automation':
        return automationHomeOf(resource.id)
      case 'webhook': {
        const row = homeRowSchema.nullish().parse(await this.deps.db.get(sql`SELECT created_by AS owner, organization_id FROM ${webhooks} WHERE id = ${resource.id}`))
        return row ? { ownerKey: row.owner, organizationId: row.organization_id } : null
      }
      case 'notification': {
        const row = homeRowSchema.nullish().parse(await this.deps.db.get(sql`SELECT user_id AS owner, organization_id FROM ${notifications} WHERE id = ${resource.id}`))
        return row ? { ownerKey: row.owner, organizationId: row.organization_id } : null
      }
      default:
        return null
    }
  }

  private async access(resource: ShareResource): Promise<ResourceAccess> {
    const [home, entries] = await Promise.all([this.homeOf(resource), this.entries(resource)])
    return { resource, home, entries }
  }

  private standingIn(principal: Principal, access: ResourceAccess): ResourceStanding {
    const actor = actorFor(principal)
    const { resource, home } = access
    if (!home) {
      if (principal.kind === 'system') return { role: 'owner' }
      const starts = resource.kind === 'session' && this.deps.sessionExists?.(resource.id) === false
      return { role: starts && (isHostOwner(principal) || principal.kind === 'org-member') ? 'owner' : 'none' }
    }
    return standingFields(standingOf(actor, {
      kind: resource.kind,
      id: resource.id,
      organizationId: home.organizationId,
      ownerKey: home.ownerKey,
      acl: access.entries.map(aclEntryOf),
    }, this.now()))
  }

  private roleIn(principal: Principal, access: ResourceAccess): ResourceRole {
    return this.standingIn(principal, access).role
  }


  async list(resourceInput: ShareResource, principal: Principal): Promise<ShareList> {
    const access = await this.access(resourceInput)
    const caller = this.standingIn(principal, access)
    if (caller.role === 'none') throw new ShareAccessError('FORBIDDEN', `This ${access.resource.kind} is not shared with you`)
    return this.listOf(withHome(access), caller, isHostOwner(principal))
  }

  /** The working links to sessions that this person may end. */
  async sessionLinks(principal: Principal): Promise<SharedSessionLinks> {
    const now = this.now()
    const scope = recordScopeOf(principal)
    const rows = sharedSessionRowSchema.array().parse(await this.deps.db.all(sql`
      SELECT e.*,
        s.created_by AS home_owner,
        s.organization_id AS home_organization_id,
        COALESCE(s.custom_title, s.title) AS session_title
      FROM ${aclEntry} l
      JOIN ${aclEntry} e ON e.resource_kind = l.resource_kind AND e.resource_id = l.resource_id
      LEFT JOIN ${session} s ON s.session_id = l.resource_id
      WHERE l.subject_kind = 'everyone' AND l.subject_id = '' AND l.resource_kind = 'session'
        AND l.link_secret_hash IS NOT NULL AND (l.expires_at IS NULL OR l.expires_at > ${now})
        AND ${isAnyOrganization(scope) ? sql`1 = 1` : sql`COALESCE(s.organization_id, l.organization_id) = ${scope}`}
      ORDER BY l.created_at DESC, l.id
    `))
    const links: SharedSessionLink[] = []
    for (const [sessionId, entries] of Map.groupBy(rows, (row) => row.resource_id)) {
      const link = entries.find((row) => row.subject_kind === 'everyone')
      if (!link?.link_secret_hash) continue
      const resource: ShareResource = { kind: 'session', id: sessionId }
      const homeRow = link.home_owner !== null && link.home_organization_id !== null
        ? { owner: link.home_owner, organization_id: link.home_organization_id }
        : null
      const access: ResourceAccess = { resource, home: this.homeFrom(resource, homeRow), entries }
      if (!access.home || !resourceRoleAtLeast(this.roleIn(principal, access), 'editor')) continue
      const shared: SharedSessionLink = { sessionId, title: link.session_title, linkId: link.link_secret_hash, role: link.role, expiresAt: link.expires_at }
      const actions = actionsOf(link)
      if (actions) shared.actions = actions
      links.push(shared)
    }
    const ends = links.flatMap((link) => link.expiresAt === null ? [] : [link.expiresAt])
    return { links, nextEndInMs: ends.length ? Math.min(...ends) - now : null }
  }

  private listOf(access: RecordedAccess, caller: ResourceStanding, isOwnerReading: boolean): ShareList {
    const shown = (key: string) => keyForReader(key, isOwnerReading)
    const link = linkRowOf(access)
    const entries: ShareList['entries'] = access.entries
      .filter((row) => row.subject_kind !== 'everyone')
      .map((row) => {
        const entry: ShareList['entries'][number] = {
          subject: row.subject_kind === 'user'
            ? { kind: 'user', id: shown(row.subject_id) }
            : row.subject_kind === 'team'
              ? { kind: 'team', id: row.subject_id }
              : { kind: 'organization', id: row.subject_id },
          role: row.role,
          grantedByUserId: shown(row.created_by),
          createdAt: row.created_at,
        }
        const actions = actionsOf(row)
        if (actions) entry.actions = actions
        return entry
      })
    const shareLink: ShareList['link'] = link ? { role: link.role, expiresAt: link.expires_at } : null
    const linkActions = link ? actionsOf(link) : null
    if (shareLink && linkActions) shareLink.actions = linkActions
    if (shareLink && link?.link_secret && resourceRoleAtLeast(caller.role, 'editor')) shareLink.secret = link.link_secret
    const list: ShareList = { resource: access.resource, ownerKey: shown(access.home.ownerKey), entries, callerRole: caller.role, link: shareLink }
    if (caller.actions?.length) list.callerActions = [...caller.actions]
    return list
  }

  async setEntries(request: ShareSetRequest, principal: Principal): Promise<ShareList> {
    if (request.entries.length > 0 && this.deps.membersReachable?.() === false) throw new ShareAccessError('HOST_NOT_LINKED', MEMBERS_CANNOT_REACH)
    await this.joinNamedOrganization(request, principal)
    return this.deps.db.transaction(async (db) => {
      const access = withHome(await this.access(request.resource))
      this.assertEditor(principal, access)
      const { resource } = access
      const organizationId = access.home.organizationId
      const grantedBy = ownerKeyOf(actorFor(principal)) ?? hostUserKey()
      const grantedByName = actorFor(principal).user?.displayName ?? null
      const next = new Map<string, { subject: ShareNamedSubject; role: ShareRole; actions: string | null }>()
      for (const entry of request.entries) {
        const parsed = shareNamedSubjectSchema.parse(entry.subject)
        const subject = parsed.kind === 'user' ? { ...parsed, id: hostKeyOf(parsed.id) } : parsed
        if (subject.kind === 'user' && subject.id === access.home.ownerKey) continue
        next.set(`${subject.kind}:${subject.id}`, { subject, ...storedRole(resource, entry.role, entry.actions) })
      }
      const before = new Map(access.entries.filter((row) => row.subject_kind !== 'everyone').map((row) => [`${row.subject_kind}:${row.subject_id}`, row]))
      const removed = [...before.entries()].filter(([key]) => !next.has(key)).map(([, row]) => row)
      if (removed.length) {
        await db.run(sql`DELETE FROM ${aclEntry} WHERE id IN (${sql.join(removed.map((row) => sql`${row.id}`), sql`, `)})`)
      }
      const now = this.now()
      const kept: EntryRow[] = []
      const added: EntryRow[] = []
      for (const [key, { subject, role, actions }] of next) {
        const existing = before.get(key)
        if (!existing) {
          added.push({ id: randomUUID(), organization_id: organizationId, resource_kind: resource.kind, resource_id: resource.id, subject_kind: subject.kind, subject_id: subject.id, role, link_secret_hash: null, link_secret: null, actions, expires_at: null, created_by: grantedBy, created_at: now, granted_at: now, granted_by_name: grantedByName })
          continue
        }
        kept.push(await changeRole(db, existing, { role, actions }, { granted_at: now, created_by: grantedBy, granted_by_name: grantedByName }))
      }
      if (added.length) {
        await db.run(sql`
          INSERT INTO ${aclEntry} (id, resource_kind, resource_id, subject_kind, subject_id, role, actions, link_secret_hash, created_by, created_at, granted_at, granted_by_name, organization_id)
          VALUES ${sql.join(added.map((row) => sql`(${row.id}, ${row.resource_kind}, ${row.resource_id}, ${row.subject_kind}, ${row.subject_id}, ${row.role}, ${row.actions}, NULL, ${row.created_by}, ${row.created_at}, ${row.granted_at}, ${row.granted_by_name}, ${row.organization_id})`), sql`, `)}
        `)
      }
      const linkRow = linkRowOf(access)
      access.entries = [...kept, ...added, ...(linkRow ? [linkRow] : [])].sort(byCreation)
      const removedUserIds = removed.filter((row) => row.subject_kind === 'user').map((row) => row.subject_id)
      if (resource.kind === 'session' && removedUserIds.length) await this.recordSessionUnshared(db, organizationId, resource.id, removedUserIds, principal)
      if (resource.kind === 'session') announceNotifications(organizationId, newlyGrantedPeople(before, [...kept, ...added]))
      log.info('share_grants_set', { kind: resource.kind, resourceId: resource.id, grants: next.size, removed: removedUserIds.length })
      const link = request.link ? await this.writeLink(access, request.link, false, organizationId, grantedBy) : null
      const held = await this.holdOrganizationAtLink(db, access, grantedBy)
      const sharedWithOrganization = held === 'added' || [...next.values()].some(({ subject }) => subject.kind === 'organization' && !before.has(`organization:${subject.id}`))
      await this.announce(organizationId, access, principal, removedUserIds, link?.guestsRevoked ?? false, sharedWithOrganization)
      return this.listOf(access, this.standingIn(principal, access), isHostOwner(principal))
    })
  }

  private async joinNamedOrganization(request: ShareSetRequest, principal: Principal): Promise<void> {
    const named = request.entries.find((entry) => entry.subject.kind === 'organization')?.subject.id
    if (!named) return
    const access = await this.access(request.resource)
    this.assertEditor(principal, access)
    const current = access.home?.organizationId ?? null
    if (current === named) return
    if (current !== null && current !== LOCAL_ORGANIZATION_ID) {
      throw new ShareAccessError('FORBIDDEN', `This ${request.resource.kind} belongs to another organization`)
    }
    const assigned = await this.deps.assignOrganization?.(request.resource, named) ?? null
    if (assigned !== named) {
      throw new ShareAccessError('FORBIDDEN', `This ${request.resource.kind} cannot be shared with that organization`)
    }
    await this.followRecordOrganization(request.resource, named)
  }

  async followRecordOrganization(resource: ShareResource, organizationId: string): Promise<void> {
    if (organizationId === LOCAL_ORGANIZATION_ID) return
    const moved = await this.deps.db.run(sql`
      UPDATE ${aclEntry} SET organization_id = ${organizationId}
      WHERE resource_kind = ${resource.kind} AND resource_id = ${resource.id} AND organization_id = ${LOCAL_ORGANIZATION_ID}
    `)
    if (moved.changes > 0) log.info('share_rows_followed_record', { kind: resource.kind, resourceId: resource.id, organizationId, rows: moved.changes })
  }

  async setLink(request: ShareSetLinkRequest, principal: Principal): Promise<ShareLink | null> {
    return this.deps.db.transaction(async () => {
      const access = withHome(await this.access(request.resource))
      this.assertEditor(principal, access)
      const current = linkRowOf(access)
      if (request.linkId !== undefined && current && current.link_secret_hash !== request.linkId) {
        throw new ShareAccessError('LINK_REPLACED', `This link was replaced. The new link to this ${access.resource.kind} still works.`)
      }
      const organizationId = access.home.organizationId
      const grantedBy = ownerKeyOf(actorFor(principal)) ?? hostUserKey()
      const change = await this.writeLink(access, request, request.regenerate === true, organizationId, grantedBy)
      const held = await this.holdOrganizationAtLink(this.deps.db, access, grantedBy)
      if (change.changed || held) await this.announce(organizationId, access, principal, [], change.guestsRevoked, held === 'added')
      return change.link
    })
  }

  private async holdOrganizationAtLink(db: Db, access: RecordedAccess, grantedBy: string): Promise<'added' | 'raised' | null> {
    const link = linkRowOf(access)
    const organizationId = access.home.organizationId
    if (!link || organizationId === LOCAL_ORGANIZATION_ID || this.deps.membersReachable?.() === false) return null
    const { resource } = access
    const linkRole = presetCovering(link.role, actionsOf(link))
    const entry = access.entries.find((row) => row.subject_kind === 'organization' && row.subject_id === organizationId)
    if (entry) {
      if (entry.role !== 'custom' && resourceRoleAtLeast(entry.role, linkRole)) return null
      const role = entry.role === 'custom' ? higherResourceRole(presetCovering(entry.role, actionsOf(entry)), linkRole) : linkRole
      if (role === 'none' || role === 'owner' || role === 'custom') return null
      await db.run(sql`UPDATE ${aclEntry} SET role = ${role}, actions = NULL WHERE id = ${entry.id}`)
      entry.role = role
      entry.actions = null
      log.info('share_organization_held_at_link', { kind: resource.kind, resourceId: resource.id, role, added: false })
      return 'raised'
    }
    const row: EntryRow = { id: randomUUID(), organization_id: organizationId, resource_kind: resource.kind, resource_id: resource.id, subject_kind: 'organization', subject_id: organizationId, role: linkRole, link_secret_hash: null, link_secret: null, actions: null, expires_at: null, created_by: grantedBy, created_at: this.now(), granted_at: null, granted_by_name: null }
    await db.run(sql`
      INSERT INTO ${aclEntry} (id, resource_kind, resource_id, subject_kind, subject_id, role, link_secret_hash, created_by, created_at, organization_id)
      VALUES (${row.id}, ${row.resource_kind}, ${row.resource_id}, 'organization', ${organizationId}, ${row.role}, NULL, ${grantedBy}, ${row.created_at}, ${organizationId})
    `)
    access.entries = [...access.entries, row].sort(byCreation)
    log.info('share_organization_held_at_link', { kind: resource.kind, resourceId: resource.id, role: linkRole, added: true })
    return 'added'
  }

  private assertEditor(principal: Principal, access: ResourceAccess): void {
    if (!resourceRoleAtLeast(this.roleIn(principal, access), 'editor')) {
      throw new ShareAccessError('FORBIDDEN', `This ${access.resource.kind} is not shared with you`)
    }
  }

  private async writeLink(
    access: ResourceAccess,
    request: { role: ShareRole | null; actions?: readonly SessionActionLeaf[]; expiresInMs?: number | null },
    regenerate: boolean,
    organizationId: string,
    grantedBy: string,
  ): Promise<{ changed: boolean; guestsRevoked: boolean; link: ShareLink | null }> {
    const { resource } = access
    const existing = linkRowOf(access)
    const db = this.deps.db
    if (request.role === null) {
      if (!existing) return { changed: false, guestsRevoked: false, link: null }
      await db.run(sql`DELETE FROM ${aclEntry} WHERE id = ${existing.id}`)
      access.entries = access.entries.filter((row) => row !== existing)
      log.info('share_link_removed', { kind: resource.kind, resourceId: resource.id })
      return { changed: true, guestsRevoked: true, link: null }
    }
    const asked = linkRole(resource, request.role, request.actions)
    const { role, actions } = storedRole(resource, asked.role, asked.actions)
    const now = this.now()
    const lifetime = request.expiresInMs === undefined ? (existing ? undefined : DEFAULT_LINK_LIFETIME_MS) : request.expiresInMs
    const expiresAt = lifetime === undefined ? existing?.expires_at ?? null : lifetime === null ? null : now + lifetime
    const answer = (row: EntryRow, secret: string): ShareLink => {
      const answered: ShareLink = { role: row.role, expiresAt: row.expires_at, secret }
      const leaves = actionsOf(row)
      if (leaves) answered.actions = leaves
      return answered
    }
    if (existing && !regenerate) {
      const changed = existing.role !== role || existing.actions !== actions || existing.expires_at !== expiresAt
      if (changed) await db.run(sql`UPDATE ${aclEntry} SET role = ${role}, actions = ${actions}, expires_at = ${expiresAt} WHERE id = ${existing.id}`)
      existing.role = role
      existing.actions = actions
      existing.expires_at = expiresAt
      log.info('share_link_set', { kind: resource.kind, resourceId: resource.id, role, rotated: false, expiresAt })
      return { changed, guestsRevoked: false, link: existing.link_secret ? answer(existing, existing.link_secret) : null }
    }
    const secret = randomBytes(32).toString('base64url')
    const row: EntryRow = existing
      ? { ...existing, role, actions, expires_at: expiresAt, link_secret_hash: hashLinkSecret(secret), link_secret: secret, created_by: grantedBy }
      : { id: randomUUID(), organization_id: organizationId, resource_kind: resource.kind, resource_id: resource.id, subject_kind: 'everyone', subject_id: '', role, actions, expires_at: expiresAt, link_secret_hash: hashLinkSecret(secret), link_secret: secret, created_by: grantedBy, created_at: now, granted_at: null, granted_by_name: null }
    await db.run(existing
      ? sql`UPDATE ${aclEntry} SET role = ${role}, actions = ${actions}, expires_at = ${expiresAt}, link_secret_hash = ${row.link_secret_hash}, link_secret = ${secret}, created_by = ${grantedBy} WHERE id = ${existing.id}`
      : sql`
        INSERT INTO ${aclEntry} (id, resource_kind, resource_id, subject_kind, subject_id, role, actions, expires_at, link_secret_hash, link_secret, created_by, created_at, organization_id)
        VALUES (${row.id}, ${row.resource_kind}, ${row.resource_id}, 'everyone', '', ${role}, ${actions}, ${expiresAt}, ${row.link_secret_hash}, ${secret}, ${grantedBy}, ${row.created_at}, ${row.organization_id})
      `)
    access.entries = [...access.entries.filter((entry) => entry !== existing), row].sort(byCreation)
    log.info('share_link_set', { kind: resource.kind, resourceId: resource.id, role, rotated: true, expiresAt })
    return { changed: true, guestsRevoked: !!existing, link: answer(row, secret) }
  }

  async resolveLinkSecret(secret: string): Promise<ResolvedLinkShare | null> {
    const hash = hashLinkSecret(secret)
    const row = entryRowSchema.nullish().parse(await this.deps.db.get(sql`
      SELECT * FROM ${aclEntry} WHERE subject_kind = 'everyone' AND link_secret_hash = ${hash}
    `))
    if (!row || this.expired(row)) return null
    return this.linkShareOf(row, hash)
  }

  async openLink(secret: string): Promise<OpenedLink | null> {
    const hash = hashLinkSecret(secret)
    const rows = openedLinkRowSchema.array().parse(await this.deps.db.all(sql`
      SELECT e.*,
        COALESCE(s.created_by, w.created_by) AS home_owner,
        COALESCE(s.organization_id, w.organization_id) AS home_organization_id,
        s.runner_host_id AS runner_host_id
      FROM ${aclEntry} l
      JOIN ${aclEntry} e ON e.resource_kind = l.resource_kind AND e.resource_id = l.resource_id
      LEFT JOIN ${session} s ON l.resource_kind = 'session' AND s.session_id = l.resource_id
      LEFT JOIN ${works} w ON l.resource_kind = 'work' AND w.id = l.resource_id
      WHERE l.subject_kind = 'everyone' AND l.link_secret_hash = ${hash}
      ORDER BY e.created_at, e.id
    `))
    const link = rows.find((row) => row.subject_kind === 'everyone' && row.link_secret_hash === hash)
    if (!link || this.expired(link)) return null
    const resource: ShareResource = { kind: link.resource_kind, id: link.resource_id }
    const homeRow = link.home_owner !== null && link.home_organization_id !== null
      ? { owner: link.home_owner, organization_id: link.home_organization_id }
      : null
    const access: ResourceAccess = { resource, home: this.homeFrom(resource, homeRow), entries: rows }
    return {
      share: this.linkShareOf(link, hash),
      runnerHostId: link.home_organization_id === link.organization_id ? link.runner_host_id : null,
      standingOf: (principal) => this.standingIn(principal, access),
    }
  }

  private expired(row: Pick<EntryRow, 'expires_at'>): boolean {
    return row.expires_at !== null && row.expires_at <= this.now()
  }

  private linkShareOf(row: EntryRow, hash: string): ResolvedLinkShare {
    const share: ResolvedLinkShare = {
      organizationId: row.organization_id,
      resource: { kind: row.resource_kind, id: row.resource_id },
      role: row.role,
      expiresAt: row.expires_at,
      sharedByUserId: row.created_by,
      linkSecretHash: hash,
    }
    const actions = actionsOf(row)
    if (actions) share.actions = actions
    return share
  }


  async mirroredRows(resource: ShareResource): Promise<SharesMirrorPayload['rows']> {
    return (await this.entries(resource)).map((row) => ({
      subjectKind: row.subject_kind,
      subjectId: row.subject_kind === 'user' ? cloudKeyOf(row.subject_id) : row.subject_id,
      role: row.role,
      linkSecretHash: row.link_secret_hash,
      grantedByUserId: cloudKeyOf(row.created_by),
      createdAt: row.created_at,
      actions: actionsOf(row),
      expiresAt: row.expires_at,
      grantedAt: row.granted_at,
      grantedByName: row.granted_by_name,
    }))
  }

  async applyMirroredRows(organizationId: string, payload: SharesMirrorPayload): Promise<void> {
    const { resource, rows } = payload
    await this.deps.db.transaction(async (db) => {
      const previous = await this.entries(resource)
      const before = previous.find((row) => row.subject_kind === 'everyone')
      await db.run(sql`
        DELETE FROM ${aclEntry}
        WHERE resource_kind = ${resource.kind} AND resource_id = ${resource.id} AND organization_id = ${organizationId}
      `)
      for (const sent of rows) {
        const row = sent.subjectKind === 'everyone' ? { ...sent, ...linkRole(resource, sent.role, leavesOf(sent.actions ?? [], { resourceId: resource.id })) } : sent
        const actions = row.role === 'custom' ? JSON.stringify(leavesOf(row.actions ?? [], { resourceId: resource.id })) : null
        await db.run(sql`
          INSERT INTO ${aclEntry} (id, resource_kind, resource_id, subject_kind, subject_id, role, actions, expires_at, link_secret_hash, link_secret, created_by, created_at, granted_at, granted_by_name, organization_id)
          VALUES (${randomUUID()}, ${resource.kind}, ${resource.id}, ${row.subjectKind}, ${row.subjectId}, ${row.role}, ${actions}, ${row.expiresAt ?? null}, ${row.linkSecretHash}, NULL, ${row.grantedByUserId}, ${row.createdAt}, ${row.grantedAt ?? null}, ${row.grantedByName ?? null}, ${organizationId})
          ON CONFLICT DO NOTHING
        `)
      }
      if (resource.kind === 'session') {
        const keyed = new Map(previous.map((row) => [`${row.subject_kind}:${row.subject_id}`, row]))
        announceNotifications(organizationId, newlyGrantedPeople(keyed, rows.map((row) => ({ subject_kind: row.subjectKind, subject_id: row.subjectId, granted_at: row.grantedAt ?? null }))))
      }
      const after = rows.find((row) => row.subjectKind === 'everyone')
      const guestsRevoked = !!before && (!after || after.linkSecretHash !== before.link_secret_hash)
      const change: ShareChange = { organizationId, resource, removedUserIds: [], guestsRevoked }
      log.info('share_rows_mirrored', { kind: resource.kind, resourceId: resource.id, organizationId, rows: rows.length, guestsRevoked })
      await afterDatabaseCommit(async () => {
        for (const listener of this.listeners) {
          try { listener(change) } catch (error) {
            log.warn('share_change_listener_failed', { error: error instanceof Error ? error.message : String(error) })
          }
        }
      })
    })
  }

  async linkEnded(resource: ShareResource, linkSecretHash: string): Promise<boolean> {
    const link = linkRowOf({ resource, home: null, entries: await this.entries(resource) })
    return !link || link.link_secret_hash !== linkSecretHash || this.expired(link)
  }

  async forget(resource: ShareResource): Promise<void> {
    await this.deps.db.run(sql`
      DELETE FROM ${aclEntry}
      WHERE resource_kind = ${resource.kind} AND resource_id = ${resource.id}
    `)
  }


  private async recordSessionUnshared(db: Db, organizationId: string, sessionId: string, recipients: string[], principal: Principal): Promise<void> {
    const record = z.object({ title: z.string().nullable(), custom_title: z.string().nullable() }).nullish().parse(await db.get(sql`
      SELECT title, custom_title FROM ${session} WHERE session_id = ${sessionId}
    `))
    const user = actorFor(principal).user
    await resolve(db, organizationId, subjectKey({ kind: 'session', sessionId }), { recipients })
    await notify(db, {
      organizationId,
      eventId: `session.unshared:${sessionId}:${this.now()}`,
      recipients,
      facts: { kind: 'session.unshared' },
      subject: { kind: 'session', sessionId },
      by: user ? { kind: 'user', user } : hostAttribution(),
      title: record?.custom_title ?? record?.title ?? 'A session',
    })
  }

  private async entries(resource: ShareResource): Promise<EntryRow[]> {
    return entryRowSchema.array().parse(await this.deps.db.all(sql`
      SELECT * FROM ${aclEntry}
      WHERE resource_kind = ${resource.kind} AND resource_id = ${resource.id}
      ORDER BY created_at, id
    `))
  }

  private async announce(
    organizationId: string,
    access: ResourceAccess,
    principal: Principal,
    removedUserIds: string[],
    guestsRevoked: boolean,
    sharedWithOrganization = false,
  ): Promise<void> {
    const actor = actorFor(principal)
    const changedBy = actor.user
    const change: ShareChange = {
      organizationId,
      resource: access.resource,
      removedUserIds,
      guestsRevoked,
    }
    if (changedBy) change.changedBy = changedBy
    if (sharedWithOrganization && changedBy) change.organizationSharedBy = actor
    const link = linkRowOf(access)
    if (link?.link_secret_hash && link.expires_at !== null) change.linkExpiry = { linkSecretHash: link.link_secret_hash, expiresAt: link.expires_at }
    await afterDatabaseCommit(async () => {
      for (const listener of this.listeners) {
        try { listener(change) } catch (error) {
          log.warn('share_change_listener_failed', { error: error instanceof Error ? error.message : String(error) })
        }
      }
    })
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
