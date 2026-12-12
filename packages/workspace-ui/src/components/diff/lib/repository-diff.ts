import type { WindowPanes } from '../../../contexts/workspace/session-windows/window-panes.svelte'
import type { DiffScope } from '@solus/contracts/types'
import type { RouteParams } from '../../../contexts/workspace/routing/route-registry'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { conversationViewStates, type ConversationViewState } from '../../conversation/lib/conversation-view-state.svelte'
import { diffRepositoryTurns } from '../diff-repository-turns.store.svelte'
import {
  chosenDiffRepository,
  diffFileOfSessionPath,
  diffRepositories,
  diffRepositoryNamed,
  type DiffRepository,
} from './diff-repositories'

type DiffWorkspace = Pick<WorkspaceContext, 'tabs' | 'lifecycle' | 'apiFor' | 'ctxFor' | 'sessionFor' | 'router'>

const moves = new WeakMap<ConversationViewState, number>()

export async function moveDiffToRepository(
  workspace: DiffWorkspace,
  tabId: string,
  to: DiffRepository,
  scope: DiffScope | undefined,
  from?: DiffRepository,
): Promise<{ scope: DiffScope | undefined } | null> {
  const view = conversationViewStates(workspace).forTab(tabId)
  const source = from ?? chosenDiffRepository(diffRepositories(workspace.sessionFor(tabId)), view.diffRepositoryPath)
  const move = (moves.get(view) ?? 0) + 1
  moves.set(view, move)
  const next = source ? await diffRepositoryTurns.scopeAcross(workspace, tabId, source, to, scope) : scope
  if (moves.get(view) !== move) return null
  view.diffRepositoryPath = to.isWorkingDirectory ? null : to.path
  return { scope: next }
}

export async function openRepositoryDiff(
  workspace: DiffWorkspace,
  tabId: string,
  repositoryPath: string | null,
  scope?: DiffScope,
  filePath?: string,
  panes?: WindowPanes,
): Promise<void> {
  const session = workspace.sessionFor(tabId)
  const repositories = diffRepositories(session)
  const workingDirectory = repositories[0]
  if (!workingDirectory) return
  const file = filePath ? diffFileOfSessionPath(repositories, filePath) : null
  const to = (repositoryPath === null ? file?.repository : diffRepositoryNamed(session, repositoryPath)) ?? workingDirectory
  const moved = await moveDiffToRepository(workspace, tabId, to, scope, workingDirectory)
  if (!moved || !workspace.tabs[tabId]) return
  const params: RouteParams['review'] = { sourceTabId: tabId, view: 'diff' }
  if (moved.scope) params.scope = moved.scope
  if (file) params.filePath = file.repository?.path === to.path ? file.path : filePath
  if (panes) return panes.showDiff(params)
  workspace.router.navigate({ name: 'review', params })
}
