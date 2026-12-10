import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { projectBadgeSchema, type ProjectBadge } from '@solus/contracts/project-badge'
import { projectDetailsSchema, PROJECT_REPOSITORIES_MAX, type ProjectDetails } from '@solus/contracts/shared-projects'
import { PROJECT_ROOTS_MAX, projectRootSchema, hasEnoughFolders, type Project, type ProjectListOptions, type ProjectRoot } from '@solus/contracts/projects'
import { isCheckout, projectRootKey, projectsHolding, newRootHeldElsewhere, withCheckouts } from '@solus/client-core/projects'
import { withNamedRepositories } from '@solus/client-core/project-folders'
import { isAbsoluteHostPath, isInsideHostPath } from '@solus/contracts/host-path'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import { organizationForNew, recordScopeOf, type RecordScope } from '../../admission/principal'
import { hostUserKey } from '../../host/host-user'
import { getDatabase, type Db } from '../../db/database'
import { runOneAtATime } from '../../lib/concurrency'
import { createLogger } from '../../logger'
import { scopeClause } from '../scope'
import { projectCheckouts, projectRecords } from './schema'

const log = createLogger('projects', 'projects.ts')

const projectRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  roots: z.string().transform(parseStoredRoots),
  updated_at: z.number(),
  deleted_at: z.number().nullable(),
  badge: z.string().nullable().transform(parseStoredBadge),
  project: z.string().nullable().transform(parseStoredDetails),
})

type ProjectRecordRow = z.infer<typeof projectRowSchema>

const PROJECT_COLUMNS = sql`id, name, roots, updated_at, deleted_at, badge, project`

function parseStoredRoots(stored: string): ProjectRoot[] {
  try {
    return projectRootSchema.array().parse(JSON.parse(stored))
  } catch {
    return []
  }
}

function parseStoredBadge(stored: string | null): ProjectBadge | undefined {
  if (!stored) return undefined
  try {
    return projectBadgeSchema.parse(JSON.parse(stored))
  } catch {
    return undefined
  }
}

const storedDetailsSchema = projectDetailsSchema.omit({ sharedProjectId: true }).extend({ projectId: z.string().min(1).max(200).optional() })

function storedDetailsOf({ sharedProjectId, ...details }: ProjectDetails): z.infer<typeof storedDetailsSchema> {
  return sharedProjectId ? { projectId: sharedProjectId, ...details } : details
}

function parseStoredDetails(stored: string | null): ProjectDetails | undefined {
  if (!stored) return undefined
  try {
    const { projectId: sharedProjectId, ...details } = storedDetailsSchema.parse(JSON.parse(stored))
    return sharedProjectId ? { ...details, sharedProjectId } : details
  } catch {
    return undefined
  }
}

const checkoutRowSchema = z.object({
  codebase_id: z.string(),
  host_id: z.string(),
  path: z.string(),
  name: z.string(),
  repository_key: z.string(),
})

type CheckoutRow = z.infer<typeof checkoutRowSchema>

async function checkoutRows(where: SQL): Promise<CheckoutRow[]> {
  return checkoutRowSchema.array().parse(await getDatabase().all(sql`
    SELECT codebase_id, host_id, path, name, repository_key FROM ${projectCheckouts}
    WHERE ${where}
    ORDER BY host_id, path
  `))
}

function projectFromRow(row: ProjectRecordRow, checkouts: readonly CheckoutRow[]): Project {
  const project: Project = { id: row.id, name: row.name, roots: row.roots, updatedAt: row.updated_at, deletedAt: row.deleted_at }
  if (row.badge) project.badge = row.badge
  if (row.project) project.details = row.project
  return withCheckouts(withNamedRepositories(project), [
    ...row.roots.filter(isCheckout),
    ...checkouts.map((checkout): ProjectRoot => ({ hostId: checkout.host_id, path: checkout.path, name: checkout.name, repositoryKey: checkout.repository_key })),
  ])
}

function isProject(project: Project): boolean {
  return project.deletedAt !== null || hasEnoughFolders(project)
}

type ProjectListener = () => void
const changedListeners = new Set<ProjectListener>()

export function onProjectsChanged(listener: ProjectListener): () => void {
  changedListeners.add(listener)
  return () => changedListeners.delete(listener)
}

function emitChanged(): void {
  for (const listener of changedListeners) listener()
}

export async function listProjects(scope: RecordScope, options: ProjectListOptions = {}): Promise<Project[]> {
  const rows = projectRowSchema.array().parse(await getDatabase().all(sql`
    SELECT ${PROJECT_COLUMNS} FROM ${projectRecords}
    WHERE ${scopeClause(scope)}${options.includeDeleted ? sql`` : sql` AND deleted_at IS NULL`}
    ORDER BY name, id
  `))
  return (await projectsFromRows(rows)).filter(isProject)
}

async function projectsFromRows(rows: readonly ProjectRecordRow[]): Promise<Project[]> {
  if (rows.length === 0) return []
  const byProject = Map.groupBy(await checkoutRows(sql`codebase_id IN (${sql.join(rows.map((row) => sql`${row.id}`), sql`, `)})`), (checkout) => checkout.codebase_id)
  return rows.map((row) => projectFromRow(row, byProject.get(row.id) ?? []))
}

async function storedProject(scope: RecordScope, projectId: string): Promise<Project | null> {
  const row = projectRowSchema.nullish().parse(await getDatabase().get(sql`
    SELECT ${PROJECT_COLUMNS} FROM ${projectRecords}
    WHERE ${scopeClause(scope)} AND id = ${projectId}
  `))
  return row ? projectFromRow(row, await checkoutRows(sql`codebase_id = ${row.id}`)) : null
}

export async function getProject(scope: RecordScope, projectId: string): Promise<Project | null> {
  const stored = await storedProject(scope, projectId)
  return stored && isProject(stored) ? stored : null
}

function assertValidProject(project: Project): void {
  if (!project.name.trim()) throw new Error('A project needs a name.')
  if (project.roots.length > PROJECT_ROOTS_MAX) throw new Error(`A project has at most ${PROJECT_ROOTS_MAX} folders.`)
  if ((project.details?.repositories?.length ?? 0) > PROJECT_REPOSITORIES_MAX) throw new Error(`A project has at most ${PROJECT_REPOSITORIES_MAX} repositories.`)
  const seen = new Set<string>()
  for (const root of project.roots) {
    if (!isAbsoluteHostPath(root.path)) throw new Error(`"${root.path}" is not an absolute path. A folder of a project is an absolute path on its host.`)
    const key = projectRootKey(root)
    if (seen.has(key)) throw new Error(`"${root.path}" is in the project two times.`)
    seen.add(key)
  }
  if (project.deletedAt !== null) return
  if (!hasEnoughFolders(project)) {
    throw new Error('A project has at least one folder.')
  }
  for (const root of project.roots) {
    const holder = project.roots.find((other) => other !== root && other.hostId === root.hostId && isInsideHostPath(other.path, root.path))
    if (holder) throw new Error(`"${root.path}" is inside "${holder.path}", which is in the project. A folder of a project covers the folders inside it.`)
  }
}

async function assertFoldersFree(organizationId: string, project: Project): Promise<void> {
  if (project.deletedAt !== null) return
  const stored = await storedProject(organizationId, project.id)
  if (stored && project.updatedAt <= stored.updatedAt) return
  const refusal = newRootHeldElsewhere(await listProjects(organizationId), project, stored?.deletedAt === null ? stored : null)
  if (refusal) throw new Error(refusal)
}

export function saveProject(organizationId: string, createdBy: string, sent: Project): Promise<Project> {
  const project = withNamedRepositories(sent)
  assertValidProject(project)
  return runOneAtATime(`project-save:${organizationId}`, () => writeProject(organizationId, createdBy, project))
}

async function writeProject(organizationId: string, createdBy: string, project: Project): Promise<Project> {
  await assertFoldersFree(organizationId, project)
  const pathsJson = JSON.stringify(project.roots.filter((root) => !isCheckout(root)))
  const isWritten = await getDatabase().transaction(async (db) => {
    const written = await db.run(sql`
      INSERT INTO ${projectRecords} (id, organization_id, created_by, name, roots, updated_at, deleted_at, badge, project)
      VALUES (${project.id}, ${organizationId}, ${createdBy}, ${project.name}, ${pathsJson}, ${project.updatedAt}, ${project.deletedAt}, ${project.badge ? JSON.stringify(project.badge) : null}, ${project.details ? JSON.stringify(storedDetailsOf(project.details)) : null})
      ON CONFLICT (id) DO UPDATE SET
        name = excluded.name,
        roots = excluded.roots,
        badge = excluded.badge,
        project = excluded.project,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at
      WHERE ${projectRecords}.organization_id = excluded.organization_id AND excluded.updated_at > ${projectRecords}.updated_at
    `)
    if (written.changes) await writeCheckouts(db, project)
    return written.changes > 0
  })
  const kept = await storedProject(organizationId, project.id)
  if (!kept) throw new Error('That project belongs to a different organization on this host.')
  if (isWritten) emitChanged()
  return kept
}

async function writeCheckouts(db: Db, project: Project): Promise<void> {
  const hostId = getHostId()
  const checkouts = project.roots.filter((root) => root.hostId === hostId && isCheckout(root))
  if (checkouts.length === 0) return
  await db.run(sql`DELETE FROM ${projectCheckouts} WHERE codebase_id = ${project.id}`)
  for (const root of checkouts) {
    await db.run(sql`
      INSERT INTO ${projectCheckouts} (codebase_id, host_id, path, name, repository_key)
      VALUES (${project.id}, ${hostId}, ${root.path}, ${root.name}, ${root.repositoryKey})
      ON CONFLICT (codebase_id, host_id, path) DO NOTHING
    `)
  }
}

export function saveCheckouts(organizationId: string, project: Project): Promise<boolean> {
  return runOneAtATime(`project-save:${organizationId}`, async () => {
    if ((await storedProject(organizationId, project.id))?.updatedAt !== project.updatedAt) return false
    await getDatabase().transaction((db) => writeCheckouts(db, project))
    emitChanged()
    return true
  })
}

export async function keepOwnCheckouts(): Promise<void> {
  const rows = projectRowSchema.array().parse(await getDatabase().all(sql`SELECT ${PROJECT_COLUMNS} FROM ${projectRecords}`))
  const old = rows.filter((row) => row.roots.some(isCheckout))
  for (const project of await projectsFromRows(old)) {
    await getDatabase().transaction(async (db) => {
      await writeCheckouts(db, project)
      await db.run(sql`
        UPDATE ${projectRecords} SET roots = ${JSON.stringify(project.roots.filter((root) => !isCheckout(root)))}, project = ${JSON.stringify(project.details && storedDetailsOf(project.details))}
        WHERE id = ${project.id}
      `)
    })
  }
  const others = await getDatabase().run(sql`DELETE FROM ${projectCheckouts} WHERE host_id <> ${getHostId()}`)
  if (!old.length && !others.changes) return
  log.info('project_checkouts_moved', { count: old.length, otherHostRows: others.changes })
  emitChanged()
}

export async function projectOrganizations(): Promise<string[]> {
  const rows = z.array(z.object({ organization_id: z.string() })).parse(await getDatabase().all(sql`SELECT DISTINCT organization_id FROM ${projectRecords} WHERE deleted_at IS NULL`))
  return rows.map((row) => row.organization_id)
}

const loggedOverlaps = new Set<string>()

export async function projectsOfFolder(scope: RecordScope, hostId: string, path: string): Promise<Project[]> {
  const holders = projectsHolding(await listProjects(scope), { hostId, path })
  const projectIds = holders.map((project) => project.id).sort()
  const overlapKey = projectIds.join('\n')
  if (projectIds.length > 1 && !loggedOverlaps.has(overlapKey)) {
    loggedOverlaps.add(overlapKey)
    log.warn('project_overlap', { projectIds, path })
  }
  return holders
}

export interface ActorProjects {
  list(options?: ProjectListOptions): Promise<Project[]>
  get(projectId: string): Promise<Project | null>
  ofFolder(hostId: string, path: string): Promise<Project[]>
  save(project: Project): Promise<Project>
}

export function projectsFor(actor: Actor): ActorProjects {
  return {
    list: (options) => listProjects(recordScopeOf(actor.principal), options),
    get: (projectId) => getProject(recordScopeOf(actor.principal), projectId),
    ofFolder: (hostId, path) => projectsOfFolder(recordScopeOf(actor.principal), hostId, path),
    save: (project) => saveProject(organizationForNew(actor.principal), ownerKeyOf(actor) ?? hostUserKey(), project),
  }
}
