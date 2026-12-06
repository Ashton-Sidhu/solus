import { isAbsolute, resolve, sep } from 'node:path'
import { z } from 'zod'
import type { PermissionMode } from '@solus/contracts/types'
import { canonicalPath, isInsideRoot, type ClientFileAccess } from './acp-client-files'
import type { AcpPermissionAnswer } from './acp-permissions'
import type { AcpToolCall } from './acp-protocol'

const MAX_CHANGED_PATHS = 256
const CHANGE_KINDS = new Set(['edit', 'delete', 'move'])
const SCOPED_MODES = new Set<PermissionMode>(['accept-edits', 'auto'])
const pathFieldSchema = z.string().nullish()
const rawInputSchema = z.looseObject({ path: pathFieldSchema, filePath: pathFieldSchema, file_path: pathFieldSchema })

function checkablePath(value: string): string | null {
  if (value.trim().length === 0 || value.includes('\0')) return null
  if (isAbsolute(value)) return value
  if (value.startsWith('~') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return null
  if (sep === '/' && value.includes('\\')) return null
  return value
}

export function changedPathsOf(toolCall: Pick<AcpToolCall, 'locations' | 'content' | 'rawInput'>): string[] | 'unknown' {
  const paths = new Set<string>()
  let complete = true
  const require = (value: string) => {
    const path = checkablePath(value)
    if (path === null) complete = false
    else paths.add(path)
  }
  for (const location of toolCall.locations ?? []) require(location.path)
  for (const entry of toolCall.content ?? []) if (entry.type === 'diff') require(entry.path)
  const input = rawInputSchema.safeParse(toolCall.rawInput)
  if (input.success) {
    for (const value of [input.data.path, input.data.filePath, input.data.file_path]) if (value !== undefined && value !== null) require(value)
  } else if (z.looseObject({}).safeParse(toolCall.rawInput).success) {
    complete = false
  }
  return complete && paths.size <= MAX_CHANGED_PATHS ? [...paths] : 'unknown'
}

export async function changeStaysInFolders(paths: string[] | 'unknown', access: Pick<ClientFileAccess, 'cwd' | 'roots' | 'isGranted'>): Promise<boolean> {
  if (paths === 'unknown' || paths.length === 0) return false
  const roots = (await Promise.all(access.roots.map((root) => canonicalPath(resolve(root))))).filter((root): root is string => root !== null)
  for (const path of paths) {
    const target = await canonicalPath(resolve(access.cwd, path))
    if (!target || !(roots.some((root) => isInsideRoot(root, target)) || access.isGranted(target))) return false
  }
  return true
}

export async function scopedChangeAnswer(
  mode: PermissionMode,
  toolCall: Pick<AcpToolCall, 'kind' | 'locations' | 'content' | 'rawInput'>,
  answer: AcpPermissionAnswer,
  access: Pick<ClientFileAccess, 'cwd' | 'roots' | 'isGranted'>,
): Promise<AcpPermissionAnswer> {
  if (answer !== 'allow' || !SCOPED_MODES.has(mode) || !CHANGE_KINDS.has(toolCall.kind ?? 'other')) return answer
  return await changeStaysInFolders(changedPathsOf(toolCall), access) ? 'allow' : 'ask'
}
