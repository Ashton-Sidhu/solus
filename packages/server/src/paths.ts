import { realpath } from 'fs/promises'
import { isAbsolute, relative, resolve, sep } from 'path'

export function isInsideRoot(root: string, target: string): boolean {
  const fromRoot = relative(resolve(root), resolve(target))
  return fromRoot === ''
    || (fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot))
}

export function toRootRelativePath(root: string, raw: string): string {
  if (!raw.trim()) throw new Error('A file path cannot be empty.')
  const fromRoot = relative(resolve(root), resolve(root, raw))
  if (!fromRoot || !isInsideRoot(root, resolve(root, raw))) {
    throw new Error(`File path is outside the repository: ${raw}`)
  }
  return fromRoot.split(sep).join('/')
}

export function realPathOf(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path))
}
