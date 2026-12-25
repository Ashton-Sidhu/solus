import { z } from 'zod'
import { hostNoticeKind } from '@solus/client-core/host-notice'
import { splitPromptFiles, stripInjectedContext } from '@solus/contracts/injected-context'
import { parseOrchestrationItems } from '@solus/contracts/session-exchange'
import { startsHistoryTurn, type SessionLoadMessage } from '@solus/contracts/session-history'
import type { AttachmentUploadRequest } from '@solus/contracts/rpc'
import type { NormalizedEvent } from '@solus/contracts/types'
import type { ForwardedMessage } from '@solus/contracts/user'
import { toolMayRead } from '../../../admission/workspace-tool-authority'
import { attachmentsRoot } from '../../../data/assets/attachment-store'
import { isInsideRoot, realPathOf } from '../../../paths'
import { messageItemId } from './session-timeline'
import type { SessionController } from './session-tools'

export const FORWARD_MESSAGE_FIELD = z.string().trim().min(1).optional().describe(
  'Forward the user’s exact words and attachments. Use "current" for the current user message or a user item_id from solus_session_read in this session. Add only your assignment separately.',
)

type UserMessage = Extract<NormalizedEvent, { type: 'user_message' }>
export type ForwardSource = { text: string; origin: ForwardedMessage; paths: string[]; images: AttachmentUploadRequest[] }

function fromHistory(message: SessionLoadMessage): UserMessage | null {
  if (!startsHistoryTurn(message) || message.questionAnswer || hostNoticeKind(message) || parseOrchestrationItems(message.content)) return null
  const { text, paths } = splitPromptFiles(message.content)
  return {
    type: 'user_message', text: stripInjectedContext(text), attachedFilePaths: paths,
    imageAttachments: message.imageAttachments, imageAttachmentRefs: message.imageAttachmentRefs,
    sender: message.sender, author: message.author, suggestedBy: message.suggestedBy,
  }
}

async function historicalMessage(controller: SessionController, sessionId: string, id: string) {
  if (!await toolMayRead({ kind: 'session', id: sessionId })) throw new Error('Cannot read the calling session.')
  const meta = await controller.getSessionInfo(sessionId)
  if (!meta) return null
  const history = await controller.loadSessionTail(meta.provider, sessionId, meta.projectPath)
  const matches = history.filter((item) => messageItemId(item.role, item.messageId, item.timestamp) === id)
  return matches.length === 1 ? fromHistory(matches[0]!) : null
}

async function attachmentsOf(message: UserMessage) {
  const paths = new Set(message.attachedFilePaths)
  for (const ref of message.imageAttachmentRefs ?? []) paths.add(ref.hostPath)
  // A line in a transcript is not authority to read an arbitrary host file.
  if (paths.size) {
    const root = await realPathOf(attachmentsRoot())
    for (const path of paths) {
      if (!isInsideRoot(root, await realPathOf(path))) throw new Error('Cannot forward a file outside the Solus attachment store.')
    }
  }
  const inline = message.imageAttachments ?? []
  const images = (message.imageAttachmentRefs?.length === inline.length ? [] : inline).map((image, i) => ({
    name: `image-${i + 1}.${image.mimeType.split('/')[1]}`, mime: image.mimeType, dataUrl: image.dataUrl,
  }))
  if (!message.text.trim() && !paths.size && !images.length) throw new Error('The selected user message is empty.')
  return { paths: [...paths], images }
}

function originOf(message: UserMessage, sessionId: string, messageId: string): ForwardedMessage {
  const prior = message.sender?.kind === 'agent' ? message.sender.forwarded : undefined
  if (prior) return { sessionId: prior.sessionId, messageId: prior.messageId, author: prior.author }
  if (message.sender) throw new Error('Only user messages can be forwarded.')
  return { sessionId, messageId, author: (message.suggestedBy ?? message.author)?.displayName }
}

export async function forwardSource(controller: SessionController | null, sessionId: string | undefined, id: string): Promise<ForwardSource> {
  if (!sessionId || !controller) throw new Error('Forwarding requires a calling Solus session.')
  // Snapshot before any asynchronous work. Queued prompts haven't reached the agent.
  const current = controller.currentMessage?.(sessionId)
  const useCurrent = id === 'current' || id === current?.message.clientPromptId
  const message = useCurrent ? current?.message : await historicalMessage(controller, sessionId, id)
  if (!message || message.via) {
    throw new Error('No forwardable user message found. Use a user item_id from this session or supply a standalone brief.')
  }
  const messageId = useCurrent && current ? message.clientPromptId ?? current.id : id
  const origin = originOf(message, sessionId, messageId)
  return { text: message.text, origin, ...await attachmentsOf(message) }
}
