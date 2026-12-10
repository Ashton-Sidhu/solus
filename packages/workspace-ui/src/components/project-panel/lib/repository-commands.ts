import { FolderGit2, FolderPlus } from '@lucide/svelte'
import type { Command } from '../../command-palette/lib/commands'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { canDriveSession } from '../../../contexts/sharing/resource-roles'
import { projectIdOf, runHost } from '../../../contexts/workspace/run-location'
import { hasSessionStarted } from '../../../lib/sessionUtils'
import { addSessionFolder } from './repository-actions'
import { projectsStore } from '../../../contexts/projects/projects.store.svelte'
import { projectItemIdOf } from '../../../contexts/projects/project-items'

type CommandWorkspace = Pick<WorkspaceContext, 'focusedSourceId' | 'activeTabId' | 'sessionFor' | 'runFor' | 'apiFor' | 'router' | 'openProjectPage'>

export function repositoryCommands(workspace: CommandWorkspace): Command[] {
  const sourceId = workspace.focusedSourceId ?? workspace.activeTabId
  if (!sourceId) return []
  const session = workspace.sessionFor(sourceId)
  const run = workspace.runFor(sourceId)
  const projectId = projectIdOf(run)
  const hasStarted = !!session && hasSessionStarted(session)
  const commands: Command[] = []
  if (session && hasStarted && canDriveSession(runHost(run), session.id)) {
    commands.push({
      id: 'session-add-folder',
      label: 'Add folder to this session',
      group: 'General',
      icon: FolderPlus,
      keywords: ['attach', 'folder', 'directory', 'repository', 'codebase', 'project', 'session'],
      run: () => addSessionFolder(workspace, sourceId),
    })
  }
  if (projectId) {
    commands.push({
      id: 'open-session-project',
      label: 'Open the project of this session',
      group: 'General',
      icon: FolderGit2,
      keywords: ['project', 'codebase', 'folders', 'repositories', 'roots'],
      run: () => workspace.openProjectPage(projectItemIdOf(projectsStore.projectOf(projectId) ?? { id: projectId }), 'palette'),
    })
  }
  return commands
}
