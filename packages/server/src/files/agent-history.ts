import { open, readFile, readdir, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { trimTrailingSeparators } from '@solus/contracts/host-path'
import type { AgentHistoryProject } from '@solus/contracts/agent-history'
import { isTaskFolderPath } from '@solus/contracts/codebases'
import { isChat } from '@solus/contracts/chat'


type AgentHistorySource = AgentHistoryProject['sources'][number]

export interface AgentHistoryRoots {
  claudeProjects: string
  codexSessions: string
}

export interface AgentHistoryLimits {
  maxFiles: number
  headBytes: number
  budgetMs: number
  maxProjects: number
}

export const AGENT_HISTORY_LIMITS: AgentHistoryLimits = {
  maxFiles: 2000,
  headBytes: 1024 * 1024,
  budgetMs: 3000,
  maxProjects: 200,
}

const MAX_LISTED_FILES = 20_000
const CODEX_SESSIONS_DEPTH = 3
const READ_CHUNK_BYTES = 64 * 1024
const READ_CONCURRENCY = 8

interface ThreadFile {
  path: string
  source: AgentHistorySource
  modifiedAt: number
}

export async function readAgentHistoryProjects(options: {
  roots: AgentHistoryRoots
  projectPaths: ReadonlySet<string>
  limits?: Partial<AgentHistoryLimits>
}): Promise<AgentHistoryProject[]> {
  const limits = { ...AGENT_HISTORY_LIMITS, ...options.limits }
  const deadline = Date.now() + limits.budgetMs
  const listed = [
    ...await claudeThreadFiles(options.roots.claudeProjects),
    ...await jsonlFilesBelow(options.roots.codexSessions, CODEX_SESSIONS_DEPTH),
  ].slice(0, MAX_LISTED_FILES)
  const files = (await withModifiedAt(listed))
    .sort((a, b) => b.modifiedAt - a.modifiedAt || a.path.localeCompare(b.path))
    .slice(0, limits.maxFiles)

  const folders = new Map<string, { sources: Set<AgentHistorySource>; threadCount: number; lastUsedAt: number }>()
  let next = 0
  const readNext = async (): Promise<void> => {
    while (next < files.length && Date.now() < deadline) {
      const file = files[next++]
      const folder = await folderOfThread(file, limits.headBytes)
      if (!folder) continue
      const entry = folders.get(folder) ?? { sources: new Set(), threadCount: 0, lastUsedAt: 0 }
      entry.sources.add(file.source)
      entry.threadCount += 1
      entry.lastUsedAt = Math.max(entry.lastUsedAt, file.modifiedAt)
      folders.set(folder, entry)
    }
  }
  await Promise.all(Array.from({ length: READ_CONCURRENCY }, readNext))

  const projects = new Map<string, { sources: Set<AgentHistorySource>; threadCount: number; lastUsedAt: number }>()
  for (const [folder, entry] of folders) {
    const project = await projectFolderOf(folder)
    if (!project) continue
    const merged = projects.get(project)
    if (!merged) {
      projects.set(project, entry)
      continue
    }
    for (const source of entry.sources) merged.sources.add(source)
    merged.threadCount += entry.threadCount
    merged.lastUsedAt = Math.max(merged.lastUsedAt, entry.lastUsedAt)
  }

  const newest = [...projects]
    .sort(([pathA, a], [pathB, b]) => b.lastUsedAt - a.lastUsedAt || pathA.localeCompare(pathB))
    .slice(0, limits.maxProjects)
  return Promise.all(newest.map(async ([path, entry]) => ({
    path,
    name: basename(path) || path,
    sources: (['claude-code', 'codex'] as const).filter((source) => entry.sources.has(source)),
    threadCount: entry.threadCount,
    lastUsedAt: entry.lastUsedAt,
    exists: await stat(path).then((info) => info.isDirectory(), () => false),
    isProject: options.projectPaths.has(path),
  })))
}

const WORKTREE_GITDIR = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/][^\\/]+\s*$/m

async function projectFolderOf(folder: string): Promise<string | null> {
  if (isChat(folder)) return null
  const dotGit = await readFile(join(folder, '.git'), 'utf8').catch(() => null)
  const checkout = dotGit ? WORKTREE_GITDIR.exec(dotGit)?.[1] : undefined
  if (checkout) return trimTrailingSeparators(resolve(folder, checkout))
  return isTaskFolderPath(folder) ? null : folder
}

async function claudeThreadFiles(root: string): Promise<Omit<ThreadFile, 'modifiedAt'>[]> {
  const projects = await readdir(root, { withFileTypes: true }).catch(() => [])
  const files: Omit<ThreadFile, 'modifiedAt'>[] = []
  for (const project of projects) {
    if (!project.isDirectory()) continue
    const dir = join(root, project.name)
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push({ path: join(dir, entry.name), source: 'claude-code' })
      if (files.length >= MAX_LISTED_FILES) return files
    }
  }
  return files
}

async function jsonlFilesBelow(dir: string, depth: number, files: Omit<ThreadFile, 'modifiedAt'>[] = []): Promise<Omit<ThreadFile, 'modifiedAt'>[]> {
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (files.length >= MAX_LISTED_FILES) break
    const path = join(dir, entry.name)
    if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push({ path, source: 'codex' })
    else if (entry.isDirectory() && depth > 0) await jsonlFilesBelow(path, depth - 1, files)
  }
  return files
}

async function withModifiedAt(files: Omit<ThreadFile, 'modifiedAt'>[]): Promise<ThreadFile[]> {
  const stated: ThreadFile[] = []
  for (let i = 0; i < files.length; i += 64) {
    const batch = await Promise.all(files.slice(i, i + 64).map(async (file) => {
      const info = await stat(file.path).catch(() => null)
      return info ? { ...file, modifiedAt: Math.trunc(info.mtimeMs) } : null
    }))
    for (const file of batch) if (file) stated.push(file)
  }
  return stated
}

async function folderOfThread(file: ThreadFile, headBytes: number): Promise<string | null> {
  const handle = await open(file.path, 'r').catch(() => null)
  if (!handle) return null
  try {
    let pending = Buffer.alloc(0)
    let offset = 0
    while (offset < headBytes) {
      const chunk = Buffer.alloc(Math.min(READ_CHUNK_BYTES, headBytes - offset))
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset)
      const atEnd = bytesRead < chunk.length
      offset += bytesRead
      pending = Buffer.concat([pending, chunk.subarray(0, bytesRead)])
      let newline = pending.indexOf(0x0a)
      while (newline !== -1) {
        const folder = folderOfEntry(pending.subarray(0, newline).toString('utf8'), file.source)
        if (folder) return folder
        pending = pending.subarray(newline + 1)
        newline = pending.indexOf(0x0a)
      }
      if (atEnd) return folderOfEntry(pending.toString('utf8'), file.source)
    }
    return null
  } catch {
    return null
  } finally {
    await handle.close().catch(() => {})
  }
}

const claudeEntrySchema = z.object({ cwd: z.string() })
const codexEntrySchema = z.object({ type: z.literal('session_meta'), payload: z.object({ cwd: z.string() }) })

function folderOfEntry(line: string, source: AgentHistorySource): string | null {
  if (!line.trim()) return null
  let entry: unknown
  try {
    entry = JSON.parse(line)
  } catch {
    return null
  }
  const cwd = source === 'claude-code'
    ? claudeEntrySchema.safeParse(entry).data?.cwd
    : codexEntrySchema.safeParse(entry).data?.payload.cwd
  if (!cwd || !isAbsolute(cwd) || cwd.includes('\0')) return null
  return trimTrailingSeparators(cwd)
}
