import { existsSync } from 'fs'
import { lstat, mkdir, readFile, realpath, stat, writeFile } from 'fs/promises'
import path from 'path'
import { COPIED_FILE_MAX_BYTES, COPIED_FILES_MAX_TOTAL_BYTES, type CopiedProjectFile, type IgnoredProjectFiles, type WorktreeIncludeChange } from '@solus/contracts/types'
import { isInsideRoot, toRootRelativePath } from '../paths'
import { runAsync } from './exec'

export const WORKTREE_INCLUDE_FILE = '.worktreeinclude'

const IGNORED_FILES_LIST_LIMIT = 500

function nulSeparated(output: string): string[] {
  return output.split('\0').filter(Boolean)
}

export async function worktreeIncludedPaths(projectPath: string, signal?: AbortSignal): Promise<string[]> {
  const includePath = path.join(projectPath, WORKTREE_INCLUDE_FILE)
  if (!existsSync(includePath)) return []
  const ignored = new Set(nulSeparated(await runAsync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], projectPath, { signal })))
  if (ignored.size === 0) return []
  const matched = nulSeparated(await runAsync('git', ['ls-files', '--others', '--ignored', `--exclude-from=${includePath}`, '-z'], projectPath, { signal }))
  return matched.filter((relativePath) => ignored.has(relativePath))
}

export async function listIgnoredProjectFiles(projectPath: string): Promise<IgnoredProjectFiles> {
  const entries = nulSeparated(await runAsync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], projectPath))
    .filter((entry) => !entry.endsWith('/'))
    .sort()
  const included = new Set(await worktreeIncludedPaths(projectPath))
  const listed = entries.slice(0, IGNORED_FILES_LIST_LIMIT)
  const files = await Promise.all(listed.map(async (relativePath) => {
    const info = await stat(path.join(projectPath, relativePath)).catch(() => null)
    return info?.isFile() ? { path: relativePath, byteLength: info.size, included: included.has(relativePath) } : null
  }))
  return {
    files: files.filter((file) => file !== null),
    truncated: entries.length > listed.length,
    hasIncludeFile: existsSync(path.join(projectPath, WORKTREE_INCLUDE_FILE)),
  }
}

function namesPath(line: string, filePath: string): boolean {
  const trimmed = line.trim()
  return trimmed === filePath || trimmed === `/${filePath}`
}

export function withoutOpposingLines(text: string, changes: readonly WorktreeIncludeChange[]): string {
  const lines = text.split('\n')
  const kept = lines.filter((line) => !changes.some((change) => {
    const trimmed = line.trim()
    return change.included
      ? trimmed.startsWith('!') && namesPath(trimmed.slice(1), change.path)
      : namesPath(trimmed, change.path)
  }))
  return kept.join('\n')
}

export function withAppendedLines(text: string, lines: readonly string[]): string {
  if (lines.length === 0) return text
  const base = text.length === 0 || text.endsWith('\n') ? text : `${text}\n`
  return `${base}${lines.join('\n')}\n`
}

export async function setWorktreeIncluded(projectPath: string, changes: readonly WorktreeIncludeChange[]): Promise<IgnoredProjectFiles> {
  const normalized = changes.map((change) => ({ path: toRootRelativePath(projectPath, change.path), included: change.included }))
  const includePath = path.join(projectPath, WORKTREE_INCLUDE_FILE)
  const current = await readFile(includePath, 'utf-8').catch(() => '')
  const cleared = withoutOpposingLines(current, normalized)
  if (cleared !== current) await writeFile(includePath, cleared)
  const included = new Set(await worktreeIncludedPaths(projectPath))
  const settling = normalized
    .filter((change) => included.has(change.path) !== change.included)
    .map((change) => (change.included ? `/${change.path}` : `!/${change.path}`))
  if (settling.length > 0 || !existsSync(includePath)) await writeFile(includePath, withAppendedLines(cleared, settling))
  return listIgnoredProjectFiles(projectPath)
}

export async function readWorktreeIncludedFiles(projectPath: string): Promise<CopiedProjectFile[]> {
  const includePath = path.join(projectPath, WORKTREE_INCLUDE_FILE)
  if (!existsSync(includePath)) return []
  const paths = [WORKTREE_INCLUDE_FILE, ...await worktreeIncludedPaths(projectPath)]
  const files: CopiedProjectFile[] = []
  let total = 0
  for (const relativePath of paths) {
    const info = await stat(path.join(projectPath, relativePath)).catch(() => null)
    if (!info?.isFile() || info.size > COPIED_FILE_MAX_BYTES || total + info.size > COPIED_FILES_MAX_TOTAL_BYTES) continue
    total += info.size
    files.push({ path: relativePath, contentBase64: (await readFile(path.join(projectPath, relativePath))).toString('base64') })
  }
  return files
}

export async function writeMissingCopiedFiles(root: string, files: readonly CopiedProjectFile[]): Promise<number> {
  const realRoot = await realpath(root)
  let written = 0
  for (const file of files) {
    const relativePath = toRootRelativePath(root, file.path)
    if (relativePath.split('/')[0].toLowerCase() === '.git') throw new Error(`A copied file cannot be written inside .git: ${file.path}`)
    const target = path.join(root, relativePath)
    if (await lstat(target).then(() => true, () => false)) continue
    await mkdir(path.dirname(target), { recursive: true })
    if (!isInsideRoot(realRoot, await realpath(path.dirname(target)))) throw new Error(`A copied file is outside the checkout: ${file.path}`)
    await writeFile(target, Buffer.from(file.contentBase64, 'base64'), { flag: 'wx' })
    written += 1
  }
  return written
}
