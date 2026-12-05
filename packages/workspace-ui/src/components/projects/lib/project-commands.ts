import { FolderGit2, FolderPlus } from '@lucide/svelte'
import type { Via } from '@solus/contracts/analytics-events'
import type { Command } from '../../command-palette/lib/commands'
import { comboHint } from '../../../lib/keybindings/manifest'
import { projectsPageRequest } from './projects-page-request.svelte'

export function projectCommands(shell: { openProjectPage(projectId?: string | null, via?: Via): void }): Command[] {
  return [{
    id: 'open-projects',
    label: 'Open projects',
    group: 'View',
    icon: FolderGit2,
    hint: comboHint('global.toggle-projects'),
    keywords: ['project', 'codebase', 'folders', 'repositories', 'team', 'shared setup'],
    run: () => shell.openProjectPage(null, 'palette'),
  }, {
    id: 'new-project',
    label: 'New project',
    group: 'View',
    icon: FolderPlus,
    keywords: ['project', 'codebase', 'create', 'folders', 'repositories', 'share'],
    run: () => {
      projectsPageRequest.askNew()
      shell.openProjectPage(null, 'palette')
    },
  }]
}
