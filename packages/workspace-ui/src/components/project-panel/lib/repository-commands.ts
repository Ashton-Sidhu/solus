import { FolderGit2, FolderPlus } from '@lucide/svelte'
import type { Command } from '../../command-palette/lib/commands'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { canDriveSession } from '../../../contexts/sharing/resource-roles'
import { codebaseOf, runHost } from '../../../contexts/workspace/run-location'
import { hasSessionStarted } from '../../../lib/sessionUtils'
import { addSessionFolder } from './repository-actions'
import { codebasesStore } from '../../../contexts/codebases/codebases.store.svelte'
import { projectIdOfCodebase } from '../../../contexts/project-list/project-list'

type CommandWorkspace = Pick<WorkspaceContext, 'focusedSourceId' | 'activeTabId' | 'sessionFor' | 'runFor' | 'apiFor' | 'router' | 'openProjectPage'>

export function repositoryCommands(workspace: CommandWorkspace): Command[] {
  const sourceId = workspace.focusedSourceId ?? workspace.activeTabId
  if (!sourceId) return []
  const session = workspace.sessionFor(sourceId)
  const run = workspace.runFor(sourceId)
  const codebaseId = codebaseOf(run)
  const hasStarted = !!session && hasSessionStarted(session)
  const commands: Command[] = []
  if (session && hasStarted && canDriveSession(runHost(run), session.id)) {
    commands.push({
      id: 'session-add-folder',
      label: 'Add folder to this session',
      group: 'General',
      icon: FolderPlus,
      keywords: ['attach', 'folder', 'directory', 'repository', 'codebase', 'session'],
      run: () => addSessionFolder(workspace, sourceId),
    })
  }
  if (codebaseId) {
    commands.push({
      id: 'open-session-codebase',
      label: 'Open the project of this session',
      group: 'General',
      icon: FolderGit2,
      keywords: ['project', 'codebase', 'folders', 'repositories', 'roots'],
      run: () => workspace.openProjectPage(projectIdOfCodebase(codebasesStore.codebaseOf(codebaseId) ?? { id: codebaseId }), 'palette'),
    })
  }
  return commands
}
