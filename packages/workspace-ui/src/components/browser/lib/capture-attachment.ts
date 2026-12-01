import type { BrowserCaptureChatRef } from '@solus/contracts/browser-types'
import { serverConnections } from '@solus/client-core/server-connections'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { runHost } from '../../../contexts/workspace/run-location'
import { requestInputFocus } from '../../../lib/inputFocus'
import { toasts, type ToastAction } from '../../../lib/toasts'

type Capture = { assetId: string; chat?: BrowserCaptureChatRef }

/** Capture the destination before sending a capture or recording start request. */
export function browserCaptureSession(workspace: WorkspaceContext, serverId: string): string | undefined {
  const tabId = workspace.chatTabIn(workspace.router.leadingPane.id) ?? workspace.chatSurfaceTabId
  const session = tabId ? workspace.sessionFor(tabId) : undefined
  return tabId && session && runHost(session.run) === serverId ? workspace.tabs[tabId]?.sessionId : undefined
}

export function browserCaptureAttachAction(
  workspace: WorkspaceContext,
  serverId: string | undefined,
  capture: Capture,
  sourceTabId?: string,
  onAttached?: () => void,
): ToastAction | undefined {
  const chat = capture.chat
  if (!serverId || !chat) return undefined
  const tabId = sourceTabId ?? workspace.tabIdForHostSession(chat.sessionId, serverId)
  const session = tabId ? workspace.sessionFor(tabId) : undefined
  if (!tabId || !session || workspace.tabs[tabId]?.sessionId !== chat.sessionId || runHost(session.run) !== serverId) return undefined
  const id = `browser-capture:${capture.assetId}`
  let attaching = false

  const matches = () => workspace.sessionFor(tabId) === session
    && workspace.tabs[tabId]?.sessionId === chat.sessionId
    && runHost(session.run) === serverId

  return {
    label: 'Attach to chat',
    onAction: async () => {
      if (attaching) return
      try {
        if (!matches()) throw new Error('Open the originating chat on the capture host.')
        attaching = true
        if (!session.prompt.attachments.some((item) => item.id === id)) {
          const api = workspace.apiFor(tabId)
          const connection = serverConnections.connectionFor(serverId)
          const generation = connection?.supervisor.sessionGeneration
          const staged = await api.browserAttachCapture(chat.sessionId, capture.assetId, chat.token)
          if (!matches() || serverConnections.connectionFor(serverId) !== connection
            || connection?.supervisor.sessionGeneration !== generation) {
            throw new Error('The chat or its host changed while attaching the capture.')
          }
          if (!session.prompt.attachments.some((item) => item.id === id)) {
            workspace.addAttachments([{
              ...staged,
              id,
              type: staged.mimeType === 'image/png' ? 'image' : 'file',
              path: staged.hostPath,
              hostServerId: serverId,
            }], tabId)
          }
        }
        onAttached?.()
        workspace.selectTab(tabId)
        if (tabId !== workspace.chatSurfaceTabId) {
          workspace.router.focusPane(workspace.router.leadingPane.id)
          requestInputFocus({ tabId })
        }
      } catch (error) {
        toasts.error('Could not attach the capture', {
          description: error instanceof Error ? error.message : String(error),
        })
      } finally {
        attaching = false
      }
    },
  }
}
