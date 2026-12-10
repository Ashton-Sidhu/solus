import type { HostApi } from '@solus/client-core/host-api'
import type { IpcContext } from '@solus/contracts/types'
import { runHost } from '../../../contexts/workspace/run-location'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { requestInputFocus } from '../../../lib/inputFocus'
import { toasts } from '../../../lib/toasts'
import { requestOpenProject } from '../../servers/lib/open-project-flow'

export const TASK_FOLDER_BRANCH_NOTE = 'A worktree of a task folder keeps the branch of its session.'

export function errorText(error: Parameters<typeof String>[0]): string {
  return error instanceof Error ? error.message : String(error)
}

export async function checkoutFolderBranch(
  api: Pick<HostApi, 'gitCheckoutBranch'>,
  ctx: IpcContext,
  branch: string,
  options?: { create?: boolean },
): Promise<string | null> {
  try {
    const result = await api.gitCheckoutBranch(ctx, branch, options)
    return result.success ? null : result.error ?? 'The checkout failed.'
  } catch (error) {
    return errorText(error)
  }
}

export function addSessionFolder(workspace: Pick<WorkspaceContext, 'sessionFor' | 'apiFor'>, tabId: string): void {
  const session = workspace.sessionFor(tabId)
  const sessionId = session?.id
  if (!sessionId) return
  requestOpenProject({
    tabId,
    serverId: runHost(session.run),
    folder: {
      target: 'this session',
      onlyServerId: runHost(session.run),
      onFolder: (path) => {
        void workspace.apiFor(tabId).sessionAttachFolder(sessionId, path)
          .then(
            (folders) => {
              const current = workspace.sessionFor(tabId)
              if (current?.id === sessionId) current.sessionFolders = folders
            },
            (error) => toasts.error("Couldn't add the folder", { description: errorText(error) }),
          )
          .finally(() => requestInputFocus({ tabId }))
      },
    },
  })
}
