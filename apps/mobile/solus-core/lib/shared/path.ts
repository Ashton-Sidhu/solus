export function isWindowsDrivePath(value: string): boolean {
  return /^[a-zA-Z]:([/\\]|$)/.test(value)
}

export function isUncPath(value: string): boolean {
  return value.startsWith('\\\\')
}

export function isNetworkPath(value: string): boolean {
  return /^[\\/]{2}/.test(value)
}

export function isWindowsAbsolutePath(value: string): boolean {
  return isUncPath(value) || isWindowsDrivePath(value)
}

export function isExplicitRelativePath(value: string): boolean {
  return (
    value === '.' ||
    value === '..' ||
    value.startsWith('./') ||
    value.startsWith('../') ||
    value.startsWith('.\\') ||
    value.startsWith('..\\')
  )
}

function isRootPath(value: string): boolean {
  return value === '/' || value === '\\' || /^[a-zA-Z]:[/\\]$/.test(value)
}

function trimTrailingPathSeparators(value: string): string {
  if (value.length === 0 || isRootPath(value)) {
    return value
  }
  const trimmed = value.startsWith('/')
    ? value.replace(/\/+$/g, '')
    : value.replace(/[\\/]+$/g, '')
  if (trimmed.length === 0) {
    return value
  }
  return /^[a-zA-Z]:$/.test(trimmed) ? `${trimmed}\\` : trimmed
}

export function normalizeProjectPathForDispatch(value: string): string {
  return trimTrailingPathSeparators(value.trim())
}

export function normalizeProjectPathForComparison(value: string): string {
  const normalized = normalizeProjectPathForDispatch(value)
  if (isWindowsDrivePath(normalized) || isUncPath(normalized)) {
    return normalized.replaceAll('/', '\\').toLowerCase()
  }
  return normalized
}

const SLASH_PREFIXED_WINDOWS_DRIVE_PATTERN = /^\/[A-Za-z]:[\\/]/

export function stripSlashPrefixedWindowsDrive(path: string): string {
  return SLASH_PREFIXED_WINDOWS_DRIVE_PATTERN.test(path) ? path.slice(1) : path
}

export function isPosixAbsolutePath(path: string): boolean {
  return (
    path.startsWith('/') && !isNetworkPath(path) && !SLASH_PREFIXED_WINDOWS_DRIVE_PATTERN.test(path)
  )
}

export function fileBasename(path: string): string {
  const isPosix = isPosixAbsolutePath(path)
  const trimmed = path.replace(isPosix ? /\/+$/ : /[/\\]+$/, '')
  if (trimmed.length === 0) return path
  const separatorIndex = isPosix
    ? trimmed.lastIndexOf('/')
    : Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return separatorIndex >= 0 ? trimmed.slice(separatorIndex + 1) : trimmed
}

export function workspaceRelativeFilePath(
  path: string,
  workspaceRoot: string | null | undefined,
): string | null {
  if (!workspaceRoot) return null
  const caseInsensitive =
    isWindowsAbsolutePath(stripSlashPrefixedWindowsDrive(workspaceRoot)) ||
    (isNetworkPath(workspaceRoot) && isUncPath(path))
  const normalizedPath = caseInsensitive
    ? stripSlashPrefixedWindowsDrive(path.replaceAll('\\', '/'))
    : path
  const normalizedRoot = (
    caseInsensitive
      ? stripSlashPrefixedWindowsDrive(workspaceRoot.replaceAll('\\', '/'))
      : workspaceRoot
  ).replace(/\/+$/, '')
  const pathForCompare = caseInsensitive ? normalizedPath.toLowerCase() : normalizedPath
  const rootForCompare = caseInsensitive ? normalizedRoot.toLowerCase() : normalizedRoot
  if (pathForCompare.replace(/\/+$/, '') === rootForCompare) return '.'
  if (!pathForCompare.startsWith(`${rootForCompare}/`)) return null
  const relativePath = normalizedPath.slice(normalizedRoot.length + 1)
  let depth = 0
  for (const segment of relativePath.split('/')) {
    if (segment === '..') depth -= 1
    else if (segment.length > 0 && segment !== '.') depth += 1
    if (depth < 0) return null
  }
  return relativePath
}

export function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || isWindowsAbsolutePath(value)
}

export function isHostPath(value: string): boolean {
  return isAbsolutePath(value) || value.startsWith('~/') || value.startsWith('~\\')
}

const QUOTED_PATH_AT_END = /(?:'((?:[^']|'\\'')+)'|"([^"]+)")\s*$/

const SHELL_ESCAPE = /\\([\s'"\\()[\]{}<>|&;$`!*?#~^=])/g

function isPastedFolderPath(value: string): boolean {
  return isAbsolutePath(value) || value.startsWith('~/')
}

export function resolvePastedPath(previous: string, next: string): string {
  const isTyping = next.startsWith(previous)
    ? next.length === previous.length + 1
    : previous.startsWith(next)
  if (isTyping) return next

  const match = QUOTED_PATH_AT_END.exec(next)
  if (match && previous.startsWith(next.slice(0, match.index).trimEnd())) {
    const quoted = match[1]?.replaceAll("'\\''", "'") ?? match[2] ?? ''
    if (isPastedFolderPath(quoted)) return quoted
  }

  const afterFolder = /[/\\]$/.test(previous) && next.startsWith(previous)
  const path = afterFolder ? next.slice(previous.length) : next
  if (!isPastedFolderPath(path)) return next
  return isWindowsAbsolutePath(path) ? path : path.replace(SHELL_ESCAPE, '$1')
}

export function resolveWorkspaceFilePath(path: string, workspaceRoot: string): string {
  if (isAbsolutePath(path) || path.startsWith('~/') || path.startsWith('~\\')) return path
  const base = workspaceRoot.replace(/[/\\]+$/, '')
  return isWindowsAbsolutePath(workspaceRoot)
    ? `${base}\\${path.replaceAll('/', '\\')}`
    : `${base}/${path}`
}
