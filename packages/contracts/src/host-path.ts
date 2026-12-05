
const SEPARATORS = /[\\/]+/
const TRAILING_SEPARATORS = /[\\/]+$/
const DRIVE = /^[A-Za-z]:(?:[\\/]|$)/

export function isWindowsHostPath(path: string): boolean {
  return DRIVE.test(path) || path.startsWith('\\\\')
}

export function isAbsoluteHostPath(path: string): boolean {
  return path.startsWith('/') || isWindowsHostPath(path)
}

export function trimTrailingSeparators(path: string): string {
  const trimmed = path.replace(TRAILING_SEPARATORS, '')
  if (!trimmed) return path.slice(0, 1)
  return /^[A-Za-z]:$/.test(trimmed) && path.length > 2 ? path.slice(0, 3) : trimmed
}

export function hostPathSegments(path: string): string[] {
  return path.split(SEPARATORS).filter(Boolean)
}

export const UPLOAD_NAME_PREFIX = /^(?:\d+-[0-9a-f]{12}|[0-9a-f]{24})-/

export function hostPathBaseName(path: string): string {
  const segments = hostPathSegments(path)
  if (segments.length === 1 && isWindowsHostPath(path)) return ''
  return segments.at(-1) ?? ''
}

export function hostPathKey(path: string): string {
  const slashed = trimTrailingSeparators(path).replaceAll('\\', '/')
  return isWindowsHostPath(path) ? slashed.toLowerCase() : slashed
}

export function sameHostPath(a: string, b: string): boolean {
  return hostPathKey(a) === hostPathKey(b)
}

export function relativeHostPath(root: string, path: string): string | null {
  const rootKey = hostPathKey(root)
  const key = hostPathKey(path)
  if (key === rootKey) return ''
  const prefix = rootKey.endsWith('/') ? rootKey : `${rootKey}/`
  if (!key.startsWith(prefix)) return null
  return trimTrailingSeparators(path).slice(prefix.length).replaceAll('\\', '/')
}

export function isInsideHostPath(root: string, path: string): boolean {
  return relativeHostPath(root, path) !== null
}

export function hostPathSeparator(path: string): '/' | '\\' {
  return isWindowsHostPath(path) ? '\\' : '/'
}

export function joinHostPath(directory: string, name: string, platform?: string | null): string {
  const separator = platform ? (platform === 'win32' ? '\\' : '/') : hostPathSeparator(directory)
  const base = trimTrailingSeparators(directory)
  const tail = name.replace(/^[\\/]+/, '').split(/[\\/]/).join(separator)
  return base.endsWith(separator) ? `${base}${tail}` : `${base}${separator}${tail}`
}

export function normalizeHostPath(path: string): string {
  const lead = path.startsWith('\\\\') ? '\\\\' : path.startsWith('/') ? '/' : ''
  const hasDrive = !lead && isWindowsHostPath(path)
  const names: string[] = []
  for (const name of hostPathSegments(path)) {
    if (name === '.') continue
    if (name !== '..') names.push(name)
    else if (names.length > (hasDrive ? 1 : 0) && names.at(-1) !== '..') names.pop()
    else if (!lead && !hasDrive) names.push(name)
  }
  return lead + names.join(hostPathSeparator(path))
}

export function hostPathFrom(from: string, to: string): string {
  const fromNames = hostPathSegments(hostPathKey(from))
  const toKeyNames = hostPathSegments(hostPathKey(to))
  const toNames = hostPathSegments(to)
  const isWindows = isWindowsHostPath(to)
  if (isWindows !== isWindowsHostPath(from) || (isWindows && fromNames[0] !== toKeyNames[0])) {
    return to.replaceAll('\\', '/')
  }
  let shared = 0
  while (shared < fromNames.length && shared < toKeyNames.length && fromNames[shared] === toKeyNames[shared]) shared++
  return [...fromNames.slice(shared).map(() => '..'), ...toNames.slice(shared)].join('/')
}
