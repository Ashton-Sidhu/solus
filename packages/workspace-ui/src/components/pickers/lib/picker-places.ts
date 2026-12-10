import type { DirectoryListResult, HostCapabilities } from '@solus/contracts/types'
import {
  appendPathSegment,
  breadcrumbTrail,
  ensureDirectoryPath,
  type BrowsePathPlatform,
} from './browse-path'

export type PlaceIcon = 'projects' | 'home' | 'root' | 'desktop' | 'documents' | 'downloads' | 'folder' | 'member'

export type GitSection = 'github' | 'url'

export interface Place {
  label: string
  path: string
  icon: PlaceIcon
}

const STANDARD_HOME_FOLDERS: Array<{ name: string; icon: PlaceIcon }> = [
  { name: 'Desktop', icon: 'desktop' },
  { name: 'Documents', icon: 'documents' },
  { name: 'Downloads', icon: 'downloads' },
]

export function memberPlacesFor(
  platform: BrowsePathPlatform,
  capabilities: Pick<HostCapabilities, 'memberFolders'> | null,
): Place[] {
  return (capabilities?.memberFolders ?? []).map((folder) => ({
    label: folder.label,
    path: ensureDirectoryPath(folder.path, platform),
    icon: 'member',
  }))
}

export function placesFor(
  platform: BrowsePathPlatform,
  capabilities: { projectsBaseDirectory?: string } | null,
  home: DirectoryListResult | null,
): Place[] {
  const homePath = ensureDirectoryPath('~', platform)
  const projectsPath = capabilities?.projectsBaseDirectory
    ? ensureDirectoryPath(capabilities.projectsBaseDirectory, platform)
    : null
  const resolvedHomePath = home?.currentPath
    ? ensureDirectoryPath(home.currentPath, platform)
    : homePath
  const filesystemRoot = breadcrumbTrail(resolvedHomePath, platform)[0]?.path
  const places: Place[] = []
  if (projectsPath && projectsPath !== homePath && projectsPath !== resolvedHomePath) {
    places.push({ label: 'Projects', path: projectsPath, icon: 'projects' })
  }
  places.push({ label: 'Home', path: homePath, icon: 'home' })
  if (filesystemRoot && filesystemRoot !== homePath && filesystemRoot !== resolvedHomePath) {
    places.push({
      label: platform === 'win32' ? filesystemRoot : 'Root',
      path: filesystemRoot,
      icon: 'root',
    })
  }
  for (const { name, icon } of STANDARD_HOME_FOLDERS) {
    if (!home?.entries.some((entry) => entry.isDir && entry.name === name)) continue
    places.push({ label: name, path: appendPathSegment(homePath, name, platform), icon })
  }
  return places
}
