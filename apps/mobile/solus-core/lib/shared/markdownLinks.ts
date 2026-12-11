import { parseFileUrlHref, splitFilePathPosition } from './fileLinks'
import type { FilePathPosition } from './fileLinks'
import { stripSlashPrefixedWindowsDrive, isNetworkPath, workspaceRelativeFilePath, isWindowsAbsolutePath } from './path'

const RELATIVE_PATH_PREFIX_PATTERN = /^(~\/|\.{1,2}\/)/

const RELATIVE_FILE_PATH_PATTERN =
  /^(?:[\p{L}\p{M}\p{N}._$+@()[\]-]+(?: +[\p{L}\p{M}\p{N}._$+@()[\]-]+)*\/)+(?:[\p{L}\p{M}\p{N}._$+@()[\]-]+(?: +[\p{L}\p{M}\p{N}._$+@()[\]-]+)*(?::\d+(?::\d+|-\d+)?)?)?$/u

const RELATIVE_FILE_NAME_PATTERN =
  /^[\p{L}\p{M}\p{N}._$+()[\]-]+(?: +[\p{L}\p{M}\p{N}._$+()[\]-]+)*\.[\p{L}\p{M}\p{N}_-]+(?::\d+(?::\d+|-\d+)?)?$/u

const EXTERNAL_SCHEME_PATTERN = /^([A-Za-z][A-Za-z0-9+.-]*):(.*)$/

const POSITION_SUFFIX_PATTERN = /:\d+(?::\d+|-\d+)?$/

const POSITION_ONLY_PATTERN = /^\d+(?::\d+|-\d+)?$/

const INLINE_CODE_WHITESPACE_PATTERN = /\s/

const SPACED_ABSOLUTE_PATH_ROOT_PATTERN = /^(?:\/|~\/|[A-Za-z]:[\\/])/

const SPACED_PATH_BODY_PATTERN =
  /^(?:[\p{L}\p{M}\p{N}._$+@()[\]-]+(?: (?!-+\p{L})[\p{L}\p{M}\p{N}._$+@()[\]-]+)*(?:[\\/]|$))+$/u

function isSpacedAbsoluteFilePath(text: string): boolean {
  const root = SPACED_ABSOLUTE_PATH_ROOT_PATTERN.exec(text)?.[0]
  if (root === undefined) return false
  const body = text.slice(root.length).replace(POSITION_SUFFIX_PATTERN, '')
  if (!SPACED_PATH_BODY_PATTERN.test(body)) return false
  const firstSpace = body.indexOf(' ')
  const foldersBeforeSpace = body.slice(0, firstSpace).split(PATH_SEPARATOR_PATTERN).slice(0, -1)
  if (foldersBeforeSpace.some((folder) => folder === 'bin' || folder === 'sbin')) return false
  const spaceInFolder = PATH_SEPARATOR_PATTERN.test(body.slice(firstSpace))
  if (!spaceInFolder && root === '/' && !/^(?:Users|home)[\\/]/.test(body)) return false
  if (PATH_SEPARATOR_PATTERN.test(body.at(-1) ?? '')) return true
  const basename = body.split(PATH_SEPARATOR_PATTERN).at(-1) ?? ''
  return FILE_EXTENSION_PATTERN.test(basename) || EXTENSIONLESS_FILE_NAMES.has(basename)
}

const PATH_SEPARATOR_PATTERN = /[\\/]/

const ELIDED_PATH_SEGMENT_PATTERN = /(?:^|[\\/])(?:\.{3,}|…)(?:[\\/]|$)/

const FILE_EXTENSION_PATTERN = /\.[A-Za-z0-9_-]+$/

const ANY_FILE_EXTENSION_PATTERN = /\.[^./\\]+$/

const VERSION_SUFFIX_PATTERN = /\d\.\d[^.]*$/

const NUMERIC_DOTTED_PATTERN = /^\d+(?:\.\d+)+$/

const POSIX_FILE_ROOT_PREFIXES = [
  '/Users/',
  '/home/',
  '/tmp/',
  '/var/',
  '/etc/',
  '/opt/',
  '/mnt/',
  '/Volumes/',
  '/private/',
  '/root/',
  '/usr/',
  '/bin/',
  '/sbin/',
  '/lib/',
  '/lib64/',
  '/srv/',
  '/dev/',
  '/proc/',
  '/sys/',
  '/run/',
  '/boot/',
  '/media/',
  '/workspace/',
  '/workspaces/',
] as const

export const EXTENSIONLESS_FILE_NAMES: ReadonlySet<string> = new Set([
  'Makefile',
  'makefile',
  'GNUmakefile',
  'Dockerfile',
  'Containerfile',
  'Justfile',
  'justfile',
  'Rakefile',
  'Gemfile',
  'Procfile',
  'Brewfile',
  'Caddyfile',
  'Vagrantfile',
  'Jenkinsfile',
  'Podfile',
  'Fastfile',
  'BUILD',
  'WORKSPACE',
  'LICENSE',
  'LICENCE',
  'COPYING',
  'NOTICE',
  'AUTHORS',
  'CONTRIBUTORS',
  'CHANGELOG',
  'README',
  'CODEOWNERS',
])

const SINGLE_LABEL_HOSTNAMES = new Set(['localhost'])

const GENERIC_HOSTNAME_TLDS = new Set([
  'com',
  'net',
  'org',
  'io',
  'dev',
  'app',
  'ai',
  'co',
  'edu',
  'gov',
  'mil',
  'info',
  'biz',
  'xyz',
  'me',
  'tv',
  'gg',
  'chat',
  'cloud',
  'site',
  'online',
  'tech',
  'store',
  'link',
])

const COUNTRY_HOSTNAME_TLDS = new Set([
  'uk',
  'de',
  'fr',
  'nl',
  'se',
  'no',
  'fi',
  'dk',
  'pl',
  'ch',
  'at',
  'be',
  'es',
  'it',
  'pt',
  'eu',
  'us',
  'ca',
  'au',
  'nz',
  'jp',
  'kr',
  'cn',
  'br',
  'ru',
  'mx',
  'ie',
  'cz',
  'tr',
  'sg',
  'hk',
  'cc',
])

function looksLikeHostname(segment: string, hasPosition: boolean): boolean {
  if (segment.startsWith('.')) return false
  const lowered = segment.toLowerCase()
  if (SINGLE_LABEL_HOSTNAMES.has(lowered)) return true
  if (NUMERIC_DOTTED_PATTERN.test(segment)) return true
  const labels = lowered.split('.')
  const lastLabel = labels.at(-1)
  if (labels.length < 2 || lastLabel === undefined) return false
  if (GENERIC_HOSTNAME_TLDS.has(lastLabel)) return true
  return !hasPosition && COUNTRY_HOSTNAME_TLDS.has(lastLabel)
}

export function inlineCodeFilePathCandidate(codeText: string): string | null {
  const trimmed = codeText.trim()
  if (trimmed.length === 0 || trimmed.includes('`') || /[<>]/.test(trimmed)) return null
  if (INLINE_CODE_WHITESPACE_PATTERN.test(trimmed) && !isSpacedAbsoluteFilePath(trimmed)) {
    return null
  }

  const candidate = isWindowsAbsolutePath(trimmed) ? trimmed : trimmed.replaceAll('\\', '/')
  const hasPosition = POSITION_SUFFIX_PATTERN.test(candidate)
  if (!hasPosition && !PATH_SEPARATOR_PATTERN.test(candidate)) return null
  if (ELIDED_PATH_SEGMENT_PATTERN.test(candidate.replace(POSITION_SUFFIX_PATTERN, ''))) return null

  const hasExplicitPathShape =
    RELATIVE_PATH_PREFIX_PATTERN.test(candidate) ||
    candidate.startsWith('/') ||
    isWindowsAbsolutePath(candidate)
  if (!hasExplicitPathShape) {
    const withoutPosition = candidate.replace(POSITION_SUFFIX_PATTERN, '')
    if (withoutPosition.endsWith('/')) return null
    const firstSegment = withoutPosition.split('/')[0] ?? withoutPosition
    if (looksLikeHostname(firstSegment, hasPosition)) return null
    const basename =
      withoutPosition
        .replace(/[/\\]+$/, '')
        .split(/[\\/]/)
        .at(-1) ?? ''
    if (VERSION_SUFFIX_PATTERN.test(basename)) return null
    if (!FILE_EXTENSION_PATTERN.test(basename)) {
      if (!hasPosition) return EXTENSIONLESS_FILE_NAMES.has(basename) ? candidate : null
      if (
        withoutPosition.includes('/') &&
        !ANY_FILE_EXTENSION_PATTERN.test(basename) &&
        !EXTENSIONLESS_FILE_NAMES.has(basename)
      ) {
        return null
      }
    }
  }
  return candidate
}

export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function normalizeMarkdownLinkDestination(value: string): string {
  const trimmed = value.trim()
  return trimmed.startsWith('<') && trimmed.endsWith('>') ? trimmed.slice(1, -1) : trimmed
}

export function splitMarkdownLinkSearchAndHash(value: string): {
  readonly path: string
  readonly hash: string
} {
  const hashIndex = value.indexOf('#')
  const pathWithSearch = hashIndex >= 0 ? value.slice(0, hashIndex) : value
  const hash = hashIndex >= 0 ? value.slice(hashIndex) : ''
  const queryIndex = pathWithSearch.indexOf('?')
  return {
    path: queryIndex >= 0 ? pathWithSearch.slice(0, queryIndex) : pathWithSearch,
    hash,
  }
}

function markdownDestinationHostPath(source: string): string | null {
  if (/^file:/i.test(source)) {
    const target = parseFileUrlHref(source)
    return target === null
      ? null
      : stripSlashPrefixedWindowsDrive(safeDecodeURIComponent(target.path))
  }
  return stripSlashPrefixedWindowsDrive(
    safeDecodeURIComponent(splitMarkdownLinkSearchAndHash(source).path),
  )
}

const DIRECT_IMAGE_SOURCE_PATTERN = /^(?:https?:|data:|blob:|\/\/)/i

const URI_SCHEME_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:/

type MarkdownImageSource =
  | { readonly _tag: 'Direct'; readonly uri: string }
  | { readonly _tag: 'WorkspaceFile'; readonly path: string; readonly relative?: true }
  | { readonly _tag: 'Blocked' }

function joinWorkspacePath(workspaceRoot: string, relativePath: string): string {
  const separator = isWindowsAbsolutePath(workspaceRoot) ? '\\' : '/'
  const root = workspaceRoot.replace(/[\\/]+$/, '')
  const path = relativePath.replace(/[\\/]/g, separator).replace(/^[\\/]+/, '')
  return `${root}${separator}${path}`
}

function hostFileSource(
  path: string,
  workspaceRoot: string | null | undefined,
): MarkdownImageSource {
  return isNetworkPath(path) && workspaceRelativeFilePath(path, workspaceRoot) === null
    ? { _tag: 'Blocked' }
    : { _tag: 'WorkspaceFile', path }
}

export function classifyMarkdownImageSource(
  value: string | null | undefined,
  workspaceRoot?: string | null,
): MarkdownImageSource {
  if (value === null || value === undefined) return { _tag: 'Blocked' }

  const source = normalizeMarkdownLinkDestination(value)
  if (source.length === 0 || source.startsWith('#') || source.startsWith('?')) {
    return { _tag: 'Blocked' }
  }
  if (DIRECT_IMAGE_SOURCE_PATTERN.test(source)) {
    return { _tag: 'Direct', uri: source }
  }

  const path = markdownDestinationHostPath(source)
  if (path === null) return { _tag: 'Blocked' }
  if (/^file:/i.test(source)) return hostFileSource(path, workspaceRoot)
  if (path.length === 0) return { _tag: 'Blocked' }
  if (path.startsWith('/') || isWindowsAbsolutePath(path)) {
    return hostFileSource(path, workspaceRoot)
  }
  if (URI_SCHEME_PATTERN.test(path) || path.startsWith('~/') || path.startsWith('~\\')) {
    return { _tag: 'Blocked' }
  }
  if (!workspaceRoot) return { _tag: 'Blocked' }

  return { _tag: 'WorkspaceFile', path: joinWorkspacePath(workspaceRoot, path), relative: true }
}

function looksLikePosixFilesystemPath(path: string): boolean {
  if (!path.startsWith('/')) return false
  if (POSIX_FILE_ROOT_PREFIXES.some((prefix) => path.startsWith(prefix))) return true
  if (POSITION_SUFFIX_PATTERN.test(path)) return true
  const basename = path.slice(path.lastIndexOf('/') + 1)
  return EXTENSIONLESS_FILE_NAMES.has(basename) || FILE_EXTENSION_PATTERN.test(basename)
}

function looksLikeFilePath(path: string, authoredPath: string): boolean {
  if (isWindowsAbsolutePath(path) || RELATIVE_PATH_PREFIX_PATTERN.test(path)) return true
  if (path.startsWith('/')) return looksLikePosixFilesystemPath(authoredPath)
  if (EXTENSIONLESS_FILE_NAMES.has(path)) return true
  return RELATIVE_FILE_PATH_PATTERN.test(authoredPath) || RELATIVE_FILE_NAME_PATTERN.test(path)
}

function hasExternalScheme(path: string): boolean {
  if (isWindowsAbsolutePath(path)) return false
  const match = path.match(EXTERNAL_SCHEME_PATTERN)
  if (!match) return false
  const rest = match[2] ?? ''
  if (rest.startsWith('//')) return true
  return !POSITION_ONLY_PATTERN.test(rest)
}

export function parseMarkdownFileLink(href: string): FilePathPosition | null {
  const normalized = normalizeMarkdownLinkDestination(href)
  if (normalized.length === 0 || normalized.startsWith('#') || normalized.startsWith('//')) {
    return null
  }

  const source =
    (normalized.toLowerCase().startsWith('file:') ? parseFileUrlHref(normalized) : null) ??
    splitMarkdownLinkSearchAndHash(normalized)
  const path = stripSlashPrefixedWindowsDrive(safeDecodeURIComponent(source.path.trim()))
  const hash = safeDecodeURIComponent(source.hash.trim())
  if (path.length === 0 || hasExternalScheme(path)) return null

  const position = parseFilePathLink(path, hash)
  if (position || /^[\\/]/.test(path) || isWindowsAbsolutePath(path)) return position
  return path.includes('\\') ? parseFilePathLink(path.replaceAll('\\', '/'), hash) : null
}

function parseFilePathLink(path: string, hash: string): FilePathPosition | null {
  const position = splitFilePathPosition(path, hash)
  return !ELIDED_PATH_SEGMENT_PATTERN.test(position.path) && looksLikeFilePath(position.path, path)
    ? position
    : null
}

export function absoluteFilePathMatches(text: string): Array<{ index: number; path: string }> {
  const paths: Array<{ index: number; path: string }> = []
  for (const match of text.matchAll(/(^|[\s(["'])(\/[^\s<>"'`]+)/g)) {
    const source = match[2]!
    let parentheses = 0
    let brackets = 0
    for (const character of source) {
      if (character === '(') parentheses += 1
      if (character === ')') parentheses -= 1
      if (character === '[') brackets += 1
      if (character === ']') brackets -= 1
    }
    let end = source.length
    while (end > 0) {
      const character = source[end - 1]!
      if (character === ')' && parentheses < 0) parentheses += 1
      else if (character === ']' && brackets < 0) brackets += 1
      else if (!'.,;!?:'.includes(character)) break
      end -= 1
    }
    const path = source.slice(0, end)
    if (path.endsWith('/') && source.startsWith('...', end)) continue
    if (
      !POSIX_FILE_ROOT_PREFIXES.some((prefix) => path.startsWith(prefix)) &&
      !POSITION_SUFFIX_PATTERN.test(path)
    )
      continue
    const basename = path.slice(path.lastIndexOf('/') + 1)
    if (
      !POSITION_SUFFIX_PATTERN.test(path) &&
      !FILE_EXTENSION_PATTERN.test(basename) &&
      !EXTENSIONLESS_FILE_NAMES.has(basename)
    )
      continue
    if (!parseMarkdownFileLink(path)) continue
    paths.push({ index: match.index + match[1]!.length, path })
  }
  return paths
}

export const UNFINISHED_DRIVE_PATH = /(?:^|\W)[A-Za-z]:(?:[\\/]\S*)?$/;
