import { realpathSync } from 'node:fs'
import { z } from 'zod'
import { taskFolderRootOf, type TaskFolder } from '@solus/contracts/codebases'
import { worktreeProjectRoot } from '@solus/contracts/types'
import { getDb } from '../db'
import { isInsideRoot } from '../paths'


export interface TaskFolderRecord extends TaskFolder {
  codebaseId: string | null
  sessionId: string | null
  createdAt: number
}

const repositoriesSchema = z.array(z.object({
  repositoryPath: z.string(),
  worktreePath: z.string(),
  name: z.string(),
}))

const rowSchema = z.object({
  root: z.string(),
  codebase_id: z.string().nullable(),
  session_id: z.string().nullable(),
  anchor: z.string(),
  primary_path: z.string(),
  primary_repository_path: z.string(),
  primary_is_worktree: z.number(),
  branch: z.string(),
  repositories: z.string(),
  created_at: z.number(),
})

const COLUMNS = 'root, codebase_id, session_id, anchor, primary_path, primary_repository_path, primary_is_worktree, branch, repositories, created_at'

function fromRow(row: z.infer<typeof rowSchema>): TaskFolderRecord {
  return {
    root: row.root,
    anchor: row.anchor,
    primaryPath: row.primary_path,
    primaryRepositoryPath: row.primary_repository_path,
    primaryIsWorktree: row.primary_is_worktree === 1,
    branch: row.branch,
    repositories: repositoriesSchema.parse(JSON.parse(row.repositories)),
    codebaseId: row.codebase_id,
    sessionId: row.session_id,
    createdAt: row.created_at,
  }
}

export function findTaskFolderContaining(path: string): TaskFolderRecord | null {
  const root = taskFolderRootOf(path)
  if (!root) return null
  const row = rowSchema.nullish().parse(getDb().prepare(`SELECT ${COLUMNS} FROM task_folders WHERE root = ? OR real_root = ? LIMIT 1`).get(root, root))
  return row ? fromRow(row) : null
}

export function projectRootOfPath(path: string): string {
  const root = taskFolderRootOf(path)
  if (!root) return worktreeProjectRoot(path)
  const record = findTaskFolderContaining(path)
  if (!record) return path
  const place = record.root + path.slice(root.length)
  const holder = record.repositories
    .filter((repository) => isInsideRoot(repository.worktreePath, place))
    .sort((a, b) => b.worktreePath.length - a.worktreePath.length)[0]
  return holder?.repositoryPath ?? record.primaryRepositoryPath
}

export function listTaskFolders(): TaskFolderRecord[] {
  return z.array(rowSchema).parse(getDb().prepare(`SELECT ${COLUMNS} FROM task_folders ORDER BY created_at, root`).all()).map(fromRow)
}

export function putTaskFolder(record: TaskFolderRecord): void {
  let realRoot = record.root
  try { realRoot = realpathSync(record.root) } catch {  }
  getDb().prepare(`
    INSERT INTO task_folders (root, real_root, codebase_id, session_id, anchor, primary_path, primary_repository_path, primary_is_worktree, branch, repositories, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(root) DO UPDATE SET
      real_root = excluded.real_root, codebase_id = excluded.codebase_id, session_id = excluded.session_id, anchor = excluded.anchor,
      primary_path = excluded.primary_path, primary_repository_path = excluded.primary_repository_path,
      primary_is_worktree = excluded.primary_is_worktree, branch = excluded.branch, repositories = excluded.repositories
  `).run(
    record.root, realRoot, record.codebaseId, record.sessionId, record.anchor, record.primaryPath, record.primaryRepositoryPath,
    record.primaryIsWorktree ? 1 : 0, record.branch, JSON.stringify(record.repositories), record.createdAt,
  )
}

export function removeTaskFolderRecord(root: string): void {
  getDb().prepare('DELETE FROM task_folders WHERE root = ?').run(root)
}
