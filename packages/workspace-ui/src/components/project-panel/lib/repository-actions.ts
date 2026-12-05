import type { HostApi } from '@solus/client-core/host-api'
import type { IpcContext } from '@solus/contracts/types'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { requestInputFocus } from '../../../lib/inputFocus'
import { toasts } from '../../../lib/toasts'
import type { DirectoryFolderChoice } from '../../servers/project-picker.svelte'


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

export function requestFolder(tabId: string, choice: DirectoryFolderChoice): void {
  window.dispatchEvent(new CustomEvent('solus:open-directory-picker', {
    detail: { tabId, intent: 'choose-folder', folderChoice: choice },
  }))
}

export function addSessionFolder(workspace: Pick<WorkspaceContext, 'sessionFor' | 'apiFor'>, tabId: string): void {
  const sessionId = workspace.sessionFor(tabId)?.id
  if (!sessionId) return
  requestFolder(tabId, {
    title: 'Add a folder to this session',
    action: 'Add folder',
    onChosen: (path) => {
      void workspace.apiFor(tabId).sessionAttachFolder(sessionId, path)
        .then(
          (folders) => {
            const session = workspace.sessionFor(tabId)
            if (session?.id === sessionId) session.sessionFolders = folders
          },
          (error) => toasts.error("Couldn't add the folder", { description: errorText(error) }),
        )
        .finally(() => requestInputFocus({ tabId }))
    },
  })
}
