import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path, { basename, isAbsolute, relative, sep } from 'node:path'
import type { ProjectEntry } from '@solus/contracts/types'
import { projectRootOfPath } from '../git/task-folder-store'
import { isChat } from '@solus/contracts/chat'

export type ManifestProject = Omit<ProjectEntry, 'repositoryKey'>
import { getDb, withTx } from '../db'
import { createLogger } from '../logger'
import { solusDir } from '../platform/paths'
import { resolveProjectKey, resolveProjectRoot } from './project-config'
import { setupProjectsRoot } from '../workspace'
import { isMemberFolder } from '../host/member-folders'
import { z } from 'zod'

const log = createLogger('main', 'projects-manifest')

const PROJECTS_DIR = path.join(solusDir(), 'projects')

const LAST_USE_INTERVAL_MS = 60_000

type ProjectsListener = () => void
const changedListeners = new Set<ProjectsListener>()

export function onProjectsChanged(listener: ProjectsListener): () => void {
  changedListeners.add(listener)
  return () => changedListeners.delete(listener)
}

function emitChanged(): void {
  for (const listener of changedListeners) listener()
}

interface ProjectRow {
  key: string
  path: string
  folder_name: string
  added_at: number
  last_used_at: number | null
}

const projectRowSchema = z.object({
  key: z.string(),
  path: z.string(),
  folder_name: z.string(),
  added_at: z.number(),
  last_used_at: z.number().nullable(),
})

function errorMessage(error: Parameters<typeof String>[0]): string {
  return error instanceof Error ? error.message : String(error)
}

function fromRow(row: ProjectRow): ManifestProject {
  return {
    key: row.key,
    path: row.path,
    folderName: row.folder_name,
    addedAt: new Date(row.added_at).toISOString(),
    lastUsedAt: new Date(row.last_used_at ?? row.added_at).toISOString(),
  }
}

async function readManifest(): Promise<ManifestProject[]> {
  const rows = z.array(projectRowSchema).parse(getDb().prepare(`
    SELECT key, path, folder_name, added_at, last_used_at
    FROM projects
  `).all())
  return rows.map(fromRow)
}

export function isOutsideProjects(cwd: string): boolean {
  if (!cwd || cwd === '~' || isChat(cwd)) return true
  const folder = path.resolve(cwd)
  const projectsRoot = path.resolve(setupProjectsRoot())
  return folder === projectsRoot
    || (path.dirname(folder) === projectsRoot && isMemberFolder(basename(folder)))
}

export async function recordProject(cwd: string): Promise<void> {
  if (isOutsideProjects(cwd)) return
  const root = resolveProjectRoot(cwd)
  if (isOutsideProjects(root)) return
  const now = Date.now()
  getDb().prepare(`
    INSERT INTO projects (key, path, folder_name, added_at, last_used_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET path = excluded.path, folder_name = excluded.folder_name, last_used_at = excluded.last_used_at
  `).run(resolveProjectKey(cwd), root, basename(root) || root, now, now)
  emitChanged()
}

export function addMemberProject(userId: string, cwd: string): void {
  if (isOutsideProjects(cwd)) return
  const root = resolveProjectRoot(projectRootOfPath(cwd))
  if (isOutsideProjects(root)) return
  getDb().prepare(`
    INSERT INTO member_projects (user_id, path, added_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id, path) DO NOTHING
  `).run(userId, root, Date.now())
}

export function memberProjectPaths(userId: string): string[] {
  return z.array(z.object({ path: z.string() }))
    .parse(getDb().prepare('SELECT path FROM member_projects WHERE user_id = ?').all(userId))
    .map((row) => row.path)
}

export function removeMemberProject(userId: string, projectPath: string): boolean {
  const removed = Number(getDb().prepare('DELETE FROM member_projects WHERE user_id = ? AND path = ?').run(userId, projectPath).changes) > 0
  if (removed) emitChanged()
  return removed
}

function holds(projectPath: string, folder: string): boolean {
  const inside = relative(projectPath, folder)
  return inside === '' || (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))
}

export function recordProjectUse(cwd: string): void {
  if (isOutsideProjects(cwd)) return
  const folder = projectRootOfPath(cwd)
  const rows = z.array(projectRowSchema.pick({ key: true, path: true })).parse(getDb().prepare('SELECT key, path FROM projects').all())
  const project = rows
    .filter((row) => holds(row.path, folder))
    .sort((a, b) => b.path.length - a.path.length)[0]
  if (!project) return
  const now = Date.now()
  const result = getDb().prepare(`
    UPDATE projects SET last_used_at = ?
    WHERE key = ? AND COALESCE(last_used_at, added_at) <= ?
  `).run(now, project.key, now - LAST_USE_INTERVAL_MS)
  if (Number(result.changes) > 0) emitChanged()
}

export async function untrackProject(projectPath: string): Promise<void> {
  if (!projectPath) return
  let removed = 0
  withTx(() => {
    const db = getDb()
    removed = Number(db.prepare('DELETE FROM projects WHERE path = ? OR key = ?').run(projectPath, resolveProjectKey(projectPath)).changes)
    db.prepare('DELETE FROM member_projects WHERE path = ?').run(projectPath)
  })
  if (removed > 0) emitChanged()
}

export async function listProjects(): Promise<ManifestProject[]> {
  const manifest = await readManifest()
  const present = manifest.filter((project) => existsSync(project.path) && !isOutsideProjects(project.path))
  if (present.length !== manifest.length) {
    try {
      const remove = getDb().prepare('DELETE FROM projects WHERE key = ?')
      const removeFromMembers = getDb().prepare('DELETE FROM member_projects WHERE path = ?')
      withTx(() => {
        for (const project of manifest) {
          if (existsSync(project.path) && !isOutsideProjects(project.path)) continue
          remove.run(project.key)
          removeFromMembers.run(project.path)
        }
      })
    } catch (err) {
      log.warn('projects_manifest_persist_failed', { error: errorMessage(err) })
    }
  }
  return present.sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt) || a.folderName.localeCompare(b.folderName))
}

export async function deleteProject(projectPath: string): Promise<void> {
  if (!projectPath) return
  const projects = await readManifest()
  const entry = projects.find((project) => project.path === projectPath)
  withTx(() => {
    const db = getDb()
    if (entry) {
      db.prepare(`DELETE FROM resource_links WHERE (source_kind = 'issue' AND source_id IN (SELECT id FROM issues WHERE project_key = ?))
        OR (target_kind = 'issue' AND target_key IN (SELECT id FROM issues WHERE project_key = ?))`).run(entry.key, entry.key)
      db.prepare('DELETE FROM issues WHERE project_key = ?').run(entry.key)
      db.prepare('DELETE FROM task_cache WHERE project_key = ?').run(entry.key)
    }
    db.prepare('DELETE FROM projects WHERE path = ?').run(projectPath)
    db.prepare('DELETE FROM member_projects WHERE path = ?').run(projectPath)
  })
  emitChanged()
  if (entry) {
    const dir = path.join(PROJECTS_DIR, entry.key)
    await rm(dir, { recursive: true, force: true }).catch((err) =>
      log.warn('project_data_remove_failed', { projectPath, error: errorMessage(err) }),
    )
  }
}
