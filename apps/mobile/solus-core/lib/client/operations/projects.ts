import { safeProjectDirName } from '@solus/contracts/project-folder-name'
import { mFallback, msg } from 'gt-react-native'
import { ensureBrowseDirectoryPath, appendBrowsePathSegment, isUnsupportedWindowsProjectPath, resolveProjectPathForDispatch } from '../state/projects'
import { isAbsolutePath, isExplicitRelativePath, isHostPath, isExplicitRelativePath as isExplicitRelativeProjectPath } from '../../shared/path'

type MFunctionType = typeof mFallback

export function getAddProjectInitialQuery(baseDirectory: string | null | undefined): string {
  const trimmed = baseDirectory?.trim() ?? ''
  if (trimmed.length === 0) return '~/'
  const isAnchored =
    trimmed === '~' ||
    isAbsolutePath(trimmed) ||
    trimmed.startsWith('~/') ||
    isExplicitRelativePath(trimmed)
  return ensureBrowseDirectoryPath(isAnchored ? trimmed : `~/${trimmed}`)
}

export function getCloneDirectoryName(repositoryOrRemoteUrl: string | null | undefined): string {
  const trimmed = (repositoryOrRemoteUrl ?? '').trim()
  const isLocalPath =
    !trimmed.includes('://') && (isHostPath(trimmed) || isExplicitRelativePath(trimmed))
  const withoutQuery = isLocalPath ? trimmed : (trimmed.split(/[?#]/)[0] ?? '')
  const schemeIndex = withoutQuery.indexOf('://')
  const hasHost = schemeIndex >= 0 || /^[^/\\:]+@[^/\\:]+:/.test(withoutQuery)
  const pathPart = schemeIndex >= 0 ? withoutQuery.slice(schemeIndex + '://'.length) : withoutQuery
  const segments = pathPart.split(/[/\\:]+/).filter((segment) => segment.trim().length > 0)
  if (hasHost && segments.length < 2) {
    return ''
  }

  const lastSegment = segments.at(-1)?.trim() ?? ''
  if (hasHost && segments.length === 2 && /^\d+$/.test(lastSegment)) {
    return ''
  }
  return lastSegment.endsWith('.git') ? lastSegment.slice(0, -'.git'.length) : lastSegment
}

export function getCloneDestinationPath(
  directoryPath: string,
  directoryName: string | null | undefined,
): string {
  const name = directoryName?.trim() ?? ''
  if (name.length === 0) {
    return directoryPath
  }
  const base = ensureBrowseDirectoryPath(directoryPath)
  return `${base}${base.endsWith('\\') ? name.replaceAll('/', '\\') : name}`
}

export function getNewProjectPathPreview(newProjectsRoot: string, name: string): string {
  return name.trim() ? getCloneDestinationPath(newProjectsRoot, safeProjectDirName(name)) : newProjectsRoot
}

export function getCloneDestinationBrowsePath(input: {
  readonly browseDirectoryPath: string
  readonly selectedDirectoryName: string
  readonly cloneDirectoryName: string
  readonly caseSensitive: boolean
}): string {
  const selectedDirectoryPath = appendBrowsePathSegment(
    input.browseDirectoryPath,
    input.selectedDirectoryName,
  )
  const selectedDirectoryMatches = input.caseSensitive
    ? input.selectedDirectoryName === input.cloneDirectoryName
    : input.selectedDirectoryName.toLowerCase() === input.cloneDirectoryName.toLowerCase()
  return selectedDirectoryMatches
    ? selectedDirectoryPath
    : getCloneDestinationPath(selectedDirectoryPath, input.cloneDirectoryName)
}

export function resolveAddProjectPath(
  input: {
    readonly rawPath: string
    readonly currentProjectCwd?: string | null
    readonly platform: string
  },
  resolve: MFunctionType = mFallback,
): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly error: string } {
  const rawPath = input.rawPath.trim()
  if (rawPath.length === 0) {
    return { ok: false, error: resolve(msg('Enter a project path.')) }
  }
  if (isUnsupportedWindowsProjectPath(rawPath, input.platform)) {
    return {
      ok: false,
      error: resolve(msg('Windows-style paths are only supported on Windows environments.')),
    }
  }
  if (isExplicitRelativeProjectPath(rawPath) && !input.currentProjectCwd) {
    return {
      ok: false,
      error: resolve(msg('Relative paths require an active project in this environment.')),
    }
  }
  const path = resolveProjectPathForDispatch(rawPath, input.currentProjectCwd)
  return path.length === 0
    ? { ok: false, error: resolve(msg('Enter a project path.')) }
    : { ok: true, path }
}
