import type { ProjectRef } from '../../../contexts/projects/project-catalog'
import { projectsStore } from '../../../contexts/projects/projects.store.svelte'
import { projectDirLabel } from '../../../lib/paths'
import type { ListProjectOption } from './list-page'

export function openAddProjectPicker(onAdded?: (option: ListProjectOption) => void): void {
  window.dispatchEvent(
    new CustomEvent('solus:open-directory-picker', {
      detail: {
        intent: 'add-project',
        onProjectAdded: (project: ProjectRef) => {
          onAdded?.({
            key: projectsStore.projectKeyFor(project.serverId, project.projectRoot),
            projectKey: project.projectRoot,
            serverId: project.serverId,
            label: projectDirLabel(project.projectRoot),
            available: true,
            removable: true,
          })
        },
      },
    }),
  )
}
