import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { codebaseBadgeSchema, type CodebaseBadge } from '@solus/contracts/codebase-badge'
import { codebaseProjectSchema, type CodebaseProject } from '@solus/contracts/shared-projects'
import { CODEBASE_ROOTS_MAX, codebaseRootSchema, hasEnoughFolders, type Codebase, type CodebaseListOptions, type CodebaseRoot } from '@solus/contracts/codebases'
import { codebaseRootKey, codebasesHolding, newRootHeldElsewhere } from '@solus/client-core/codebases'
import { isAbsoluteHostPath, isInsideHostPath } from '@solus/contracts/host-path'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { organizationForNew, recordScopeOf, type RecordScope } from '../../admission/principal'
import { hostUserKey } from '../../host/host-user'
import { getDatabase } from '../../db/database'
import { runOneAtATime } from '../../lib/concurrency'
import { createLogger } from '../../logger'
import { scopeClause } from '../scope'
import { codebases } from './schema'

const log = createLogger('codebases', 'codebases.ts')

const codebaseRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  roots: z.string().transform(parseStoredRoots),
  updated_at: z.number(),
  deleted_at: z.number().nullable(),
  badge: z.string().nullable().transform(parseStoredBadge),
  project: z.string().nullable().transform(parseStoredProject),
})

type CodebaseRow = z.infer<typeof codebaseRowSchema>

const CODEBASE_COLUMNS = sql`id, name, roots, updated_at, deleted_at, badge, project`

function parseStoredRoots(stored: string): CodebaseRoot[] {
  try {
    return codebaseRootSchema.array().parse(JSON.parse(stored))
  } catch {
    return []
  }
}

function parseStoredBadge(stored: string | null): CodebaseBadge | undefined {
  if (!stored) return undefined
  try {
    return codebaseBadgeSchema.parse(JSON.parse(stored))
  } catch {
    return undefined
  }
}

function parseStoredProject(stored: string | null): CodebaseProject | undefined {
  if (!stored) return undefined
  try {
    return codebaseProjectSchema.parse(JSON.parse(stored))
  } catch {
    return undefined
  }
}

function codebaseFromRow(row: CodebaseRow): Codebase {
  const codebase: Codebase = { id: row.id, name: row.name, roots: row.roots, updatedAt: row.updated_at, deletedAt: row.deleted_at }
  if (row.badge) codebase.badge = row.badge
  if (row.project) codebase.project = row.project
  return codebase
}

function isCodebase(codebase: Codebase): boolean {
  return codebase.deletedAt !== null || hasEnoughFolders(codebase)
}

type CodebaseListener = () => void
const changedListeners = new Set<CodebaseListener>()

export function onCodebasesChanged(listener: CodebaseListener): () => void {
  changedListeners.add(listener)
  return () => changedListeners.delete(listener)
}

function emitChanged(): void {
  for (const listener of changedListeners) listener()
}

export async function listCodebases(scope: RecordScope, options: CodebaseListOptions = {}): Promise<Codebase[]> {
  const rows = codebaseRowSchema.array().parse(await getDatabase().all(sql`
    SELECT ${CODEBASE_COLUMNS} FROM ${codebases}
    WHERE ${scopeClause(scope)}${options.includeDeleted ? sql`` : sql` AND deleted_at IS NULL`}
    ORDER BY name, id
  `))
  return rows.map(codebaseFromRow).filter(isCodebase)
}

async function storedCodebase(scope: RecordScope, codebaseId: string): Promise<Codebase | null> {
  const row = codebaseRowSchema.nullish().parse(await getDatabase().get(sql`
    SELECT ${CODEBASE_COLUMNS} FROM ${codebases}
    WHERE ${scopeClause(scope)} AND id = ${codebaseId}
  `))
  return row ? codebaseFromRow(row) : null
}

export async function getCodebase(scope: RecordScope, codebaseId: string): Promise<Codebase | null> {
  const stored = await storedCodebase(scope, codebaseId)
  return stored && isCodebase(stored) ? stored : null
}

function assertValidCodebase(codebase: Codebase): void {
  if (!codebase.name.trim()) throw new Error('A codebase needs a name.')
  if (codebase.roots.length > CODEBASE_ROOTS_MAX) throw new Error(`A codebase has at most ${CODEBASE_ROOTS_MAX} folders.`)
  const seen = new Set<string>()
  for (const root of codebase.roots) {
    if (!isAbsoluteHostPath(root.path)) throw new Error(`"${root.path}" is not an absolute path. A folder of a codebase is an absolute path on its host.`)
    const key = codebaseRootKey(root)
    if (seen.has(key)) throw new Error(`"${root.path}" is in the codebase two times.`)
    seen.add(key)
  }
  if (codebase.deletedAt !== null) return
  if (!hasEnoughFolders(codebase)) {
    throw new Error('A project has at least one folder.')
  }
  for (const root of codebase.roots) {
    const holder = codebase.roots.find((other) => other !== root && other.installationId === root.installationId && isInsideHostPath(other.path, root.path))
    if (holder) throw new Error(`"${root.path}" is inside "${holder.path}", which is in the codebase. A folder of a codebase covers the folders inside it.`)
  }
}

async function assertFoldersFree(organizationId: string, codebase: Codebase): Promise<void> {
  if (codebase.deletedAt !== null) return
  const stored = await storedCodebase(organizationId, codebase.id)
  if (stored && codebase.updatedAt <= stored.updatedAt) return
  const refusal = newRootHeldElsewhere(await listCodebases(organizationId), codebase, stored?.deletedAt === null ? stored : null)
  if (refusal) throw new Error(refusal)
}

export function saveCodebase(organizationId: string, createdBy: string, codebase: Codebase): Promise<Codebase> {
  assertValidCodebase(codebase)
  return runOneAtATime(`codebase-save:${organizationId}`, () => writeCodebase(organizationId, createdBy, codebase))
}

async function writeCodebase(organizationId: string, createdBy: string, codebase: Codebase): Promise<Codebase> {
  await assertFoldersFree(organizationId, codebase)
  const db = getDatabase()
  const written = await db.run(sql`
    INSERT INTO ${codebases} (id, organization_id, created_by, name, roots, updated_at, deleted_at, badge, project)
    VALUES (${codebase.id}, ${organizationId}, ${createdBy}, ${codebase.name}, ${JSON.stringify(codebase.roots)}, ${codebase.updatedAt}, ${codebase.deletedAt}, ${codebase.badge ? JSON.stringify(codebase.badge) : null}, ${codebase.project ? JSON.stringify(codebase.project) : null})
    ON CONFLICT (id) DO UPDATE SET
      name = excluded.name,
      roots = excluded.roots,
      badge = excluded.badge,
      project = excluded.project,
      updated_at = excluded.updated_at,
      deleted_at = excluded.deleted_at
    WHERE codebases.organization_id = excluded.organization_id AND excluded.updated_at > codebases.updated_at
  `)
  const kept = await storedCodebase(organizationId, codebase.id)
  if (!kept) throw new Error('That codebase belongs to a different organization on this host.')
  if (written.changes) emitChanged()
  return kept
}

const loggedOverlaps = new Set<string>()

export async function codebasesOfFolder(scope: RecordScope, installationId: string, path: string): Promise<Codebase[]> {
  const holders = codebasesHolding(await listCodebases(scope), { installationId, path })
  const codebaseIds = holders.map((codebase) => codebase.id).sort()
  const overlapKey = codebaseIds.join('\n')
  if (codebaseIds.length > 1 && !loggedOverlaps.has(overlapKey)) {
    loggedOverlaps.add(overlapKey)
    log.warn('codebase_overlap', { codebaseIds, path })
  }
  return holders
}

export interface ActorCodebases {
  list(options?: CodebaseListOptions): Promise<Codebase[]>
  get(codebaseId: string): Promise<Codebase | null>
  ofFolder(installationId: string, path: string): Promise<Codebase[]>
  save(codebase: Codebase): Promise<Codebase>
}

export function codebasesFor(actor: Actor): ActorCodebases {
  return {
    list: (options) => listCodebases(recordScopeOf(actor.principal), options),
    get: (codebaseId) => getCodebase(recordScopeOf(actor.principal), codebaseId),
    ofFolder: (installationId, path) => codebasesOfFolder(recordScopeOf(actor.principal), installationId, path),
    save: (codebase) => saveCodebase(organizationForNew(actor.principal), ownerKeyOf(actor) ?? hostUserKey(), codebase),
  }
}
