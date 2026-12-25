import { isWindowsDrivePath, isUncPath, isWindowsAbsolutePath, normalizeProjectPathForDispatch } from '../../shared/path'

export const isWindowsPlatform = (platform: string): boolean => {
  return /^win(dows)?/i.test(platform)
}

function getAbsolutePathKind(value: string): 'unix' | 'windows' | null {
  if (isWindowsDrivePath(value) || isUncPath(value)) {
    return 'windows'
  }
  if (value.startsWith('/')) {
    return 'unix'
  }
  return null
}

function preferredPathSeparator(value: string): '/' | '\\' {
  const absolutePathKind = getAbsolutePathKind(value)
  if (absolutePathKind === 'windows') return '\\'
  if (absolutePathKind === 'unix') return '/'
  return value.includes('\\') ? '\\' : '/'
}

export function hasTrailingPathSeparator(value: string): boolean {
  return (getAbsolutePathKind(value) === 'unix' ? /\/$/ : /[\\/]$/).test(value)
}

function splitPathSegments(value: string, separator: '/' | '\\'): string[] {
  return value.split(separator === '/' ? /\/+/ : /[\\/]+/).filter(Boolean)
}

function getLastPathSeparatorIndex(value: string): number {
  if (getAbsolutePathKind(value) === 'unix') {
    return value.lastIndexOf('/')
  }
  return Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'))
}

function splitAbsolutePath(value: string): {
  root: string
  separator: '/' | '\\'
  segments: string[]
} | null {
  if (isWindowsDrivePath(value)) {
    const root = `${value.slice(0, 2)}\\`
    const segments = splitPathSegments(value.slice(root.length), '\\')
    return { root, separator: '\\', segments }
  }
  if (isUncPath(value)) {
    const segments = splitPathSegments(value, '\\')
    const [server, share, ...rest] = segments
    if (!server || !share) return null
    return {
      root: `\\\\${server}\\${share}\\`,
      separator: '\\',
      segments: rest,
    }
  }
  if (value.startsWith('/')) {
    return {
      root: '/',
      separator: '/',
      segments: splitPathSegments(value.slice(1), '/'),
    }
  }
  return null
}

export function isFilesystemBrowseQuery(value: string, platform = ''): boolean {
  const allowWindowsPaths = isWindowsPlatform(platform)
  return (
    value.startsWith('./') ||
    value.startsWith('../') ||
    value.startsWith('.\\') ||
    value.startsWith('..\\') ||
    value.startsWith('/') ||
    value.startsWith('~/') ||
    (allowWindowsPaths && isWindowsAbsolutePath(value))
  )
}

export function isUnsupportedWindowsProjectPath(value: string, platform: string): boolean {
  return isWindowsAbsolutePath(value) && !isWindowsPlatform(platform)
}

export function inferProjectTitleFromPath(value: string): string {
  const normalized = normalizeProjectPathForDispatch(value)
  const absolutePath = splitAbsolutePath(normalized)
  if (absolutePath) {
    return absolutePath.segments.findLast(Boolean) ?? normalized
  }
  const segments = normalized.split(/[/\\]/)
  return segments.findLast(Boolean) ?? normalized
}

export function appendBrowsePathSegment(currentPath: string, segment: string): string {
  const separator = preferredPathSeparator(currentPath)
  return `${getBrowseDirectoryPath(currentPath)}${segment}${separator}`
}

export function getBrowseLeafPathSegment(currentPath: string): string {
  const lastSeparatorIndex = getLastPathSeparatorIndex(currentPath)
  return currentPath.slice(lastSeparatorIndex + 1)
}

export function getBrowseDirectoryPath(currentPath: string): string {
  if (hasTrailingPathSeparator(currentPath)) {
    return currentPath
  }
  const lastSeparatorIndex = getLastPathSeparatorIndex(currentPath)
  return lastSeparatorIndex < 0 ? currentPath : currentPath.slice(0, lastSeparatorIndex + 1)
}

export function ensureBrowseDirectoryPath(currentPath: string): string {
  const trimmed = currentPath.trim()
  if (trimmed.length === 0 || hasTrailingPathSeparator(trimmed)) {
    return trimmed
  }
  return `${trimmed}${preferredPathSeparator(trimmed)}`
}

export function getBrowseParentPath(currentPath: string): string | null {
  const trimmed = normalizeProjectPathForDispatch(currentPath)
  const absolutePath = splitAbsolutePath(trimmed)
  if (absolutePath) {
    if (absolutePath.segments.length === 0) return null
    if (absolutePath.segments.length === 1) return absolutePath.root
    const parentSegments = absolutePath.segments.slice(0, -1).join(absolutePath.separator)
    return `${absolutePath.root}${parentSegments}${absolutePath.separator}`
  }

  const lastSeparatorIndex = getLastPathSeparatorIndex(trimmed)
  if (lastSeparatorIndex < 0) return null
  return trimmed.slice(0, lastSeparatorIndex + 1)
}

export function canNavigateUp(currentPath: string): boolean {
  return hasTrailingPathSeparator(currentPath) && getBrowseParentPath(currentPath) !== null
}
