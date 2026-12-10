import type { ProjectBadge } from '@solus/contracts/project-badge'
import type { Project } from '@solus/contracts/projects'
import type { ProjectFolder, ProjectFolderSource } from './project-folders'

export const PROJECT_ICON_CELLS = 2
export const PROJECT_ICON_LETTERS_MIN_SIZE = 28

export interface ProjectIconSource extends ProjectFolderSource {
  name: string
  badge?: ProjectBadge | undefined
}

export interface ProjectIconCell<Favicon> {
  name: string
  favicon: Favicon | null
}

export function projectIconCells<Favicon>(
  folders: readonly ProjectIconCell<Favicon>[],
  isSame: (a: Favicon, b: Favicon) => boolean,
): ProjectIconCell<Favicon>[] {
  const withFavicon: ProjectIconCell<Favicon>[] = []
  const withLetter: ProjectIconCell<Favicon>[] = []
  for (const folder of folders) {
    const { favicon } = folder
    const isNew = favicon !== null && !withFavicon.some((held) => held.favicon !== null && isSame(held.favicon, favicon))
    if (isNew) withFavicon.push(folder)
    else withLetter.push({ name: folder.name, favicon: null })
  }
  return [...withFavicon, ...withLetter].slice(0, PROJECT_ICON_CELLS)
}

export function hasManyFolders(folders: readonly ProjectFolder[]): boolean {
  return folders.length > 1 || folders.some((folder) => folder.roots.some((root) => root.container))
}

export function projectIconSourceOf(project: Pick<Project, 'name' | 'badge' | 'roots' | 'details'>): ProjectIconSource {
  return { name: project.name, badge: project.badge, roots: project.roots, repositories: project.details?.repositories }
}
