import { isAbsolute, join } from 'path'
import { getFinder } from './file-finder'

export function requestedRelativePath(raw: string): string | null {
  if (!raw || isAbsolute(raw) || raw.startsWith('~')) return null
  const normalized = raw.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '')
  if (!normalized || normalized === '.' || normalized.split('/').includes('..')) return null
  return normalized
}

export async function resolveProjectPathBySuffix(
  root: string,
  requestedPath: string,
): Promise<string | null> {
  const target = requestedRelativePath(requestedPath)
  if (!target) return null

  const finder = await getFinder(root)
  if (!finder) return null

  const literal = target.replace(/[*?[\]{}()!]/g, '\\$&')
  const result = finder.glob(`**/${literal}`, { pageSize: 1 })
  if (!result.ok || result.value.totalMatched !== 1) return null
  return join(root, result.value.items[0].relativePath)
}
