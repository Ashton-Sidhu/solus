import { foldersStore } from '../../../contexts/projects/folders.store.svelte'
import { projectDirLabel } from '../../../lib/paths'
import { requestOpenProject } from '../../servers/lib/open-project-flow'
import type { ListProjectOption } from './list-page'

export function openAddProjectPicker(onAdded?: (option: ListProjectOption) => void): void {
  requestOpenProject({
    onProjectOpened: (project) => {
      onAdded?.({
        key: foldersStore.projectKeyFor(project.serverId, project.projectRoot),
        projectKey: project.projectRoot,
        serverId: project.serverId,
        label: projectDirLabel(project.projectRoot),
        available: true,
        removable: true,
      })
    },
  })
}
