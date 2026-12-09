import type { Attachment, Prompt, PromptFileRef, PromptImageRef, PromptOptions, Session, SessionMetadataGenerationContext } from '@solus/contracts/types'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostReferenceContext } from '@solus/contracts/host-link'
import { dataUrlPixelSize } from '@solus/contracts/image-size'
import type { PlanStore } from '../plans/plan.store.svelte'
import type { WorksStore } from '../works/works.store.svelte'
import { runHost } from './run-location'

export interface PromptImagePayload {
  refs: PromptImageRef[]
  inline: NonNullable<PromptOptions['imageAttachments']>
}

export class PromptComposer {
  constructor(
    private planStore: PlanStore,
    private worksStore: WorksStore,
    private draftPromptFor: (sessionId: string) => Prompt | undefined = () => undefined,
  ) {}

  compose(prompt: string, input: Prompt, session: Session): string {
    let fullPrompt = prompt
    if (input.planRefs.length > 0) {
      const planCtx = input.planRefs.map((ref) => {
        const plan = this.planStore.get(ref.planId)
        if (plan?.filePath) {
          return `[Referenced Plan: ${ref.title}]\nFile path: ${plan.filePath}`
        }
        return `[Referenced Plan: ${ref.title}]\n${plan?.content || '(Plan content unavailable)'}`
      }).join('\n\n')
      fullPrompt = fullPrompt ? `${fullPrompt}\n\n${planCtx}` : planCtx
    }
    if (input.workRefs.length > 0) {
      const workCtx = input.workRefs.map((ref) => {
        const work = this.worksStore.get(ref.workId)
        const parts = [
          `[Referenced Work: ${ref.title}]`,
          `Type: ${work?.type ?? ref.type}`,
          `Work id: ${work?.id ?? ref.workId} (read it with read_work)`,
        ]
        return parts.join('\n')
      }).join('\n\n')
      fullPrompt = fullPrompt ? `${fullPrompt}\n\n${workCtx}` : workCtx
    }
    if (input.sessionRefs.length > 0) {
      const sessionCtx = input.sessionRefs.map((ref) => {
        const draft = ref.sessionId === session.id ? undefined : this.draftPromptFor(ref.sessionId)
        if (draft) {
          return `[Referenced Draft] ${JSON.stringify({
            title: ref.title,
            text: draft.text,
            attachments: draft.attachments.map((attachment) => attachment.name),
          })}`
        }
        return [
          `[Referenced Session: "${ref.title}" (session_id: ${ref.sessionId}, provider: ${ref.provider})]`,
          `Call solus_session_read with session_id "${ref.sessionId}" to read its transcript before responding.`,
        ].join('\n')
      }).join('\n\n')
      fullPrompt = fullPrompt ? `${fullPrompt}\n\n${sessionCtx}` : sessionCtx
    }
    const hostCtx = hostReferenceContext(prompt, (host) => serverConnections.resolveId(host.serverId) === runHost(session.run))
    if (hostCtx) fullPrompt = `${fullPrompt}\n\n${hostCtx}`
    if (session.boundWorkId) {
      const boundWork = this.worksStore.get(session.boundWorkId)
      if (!boundWork) {
        session.boundWorkId = null
      } else {
        const boundBlock = [
          `[Working On - "${boundWork.title}" (work_id: ${boundWork.id})]`,
          `Call read_work with work_id "${boundWork.id}" to read the current content. To revise it, call update_work with the same work_id - do not emit a new fence.`,
        ].join('\n')
        fullPrompt = fullPrompt ? `${fullPrompt}\n\n${boundBlock}` : boundBlock
      }
    }
    const textAttachments = input.attachments.filter((a) => a.type !== 'image')
    if (textAttachments.length > 0) {
      const attachmentCtx = composeAttachmentContext(textAttachments, runHost(session.run))
      fullPrompt = `${attachmentCtx}\n\n${fullPrompt}`
    }
    return fullPrompt
  }

  composeImages(input: Prompt): Array<{ mimeType: string; dataUrl: string }> {
    return input.attachments
      .filter((a) => a.type === 'image' && !!a.dataUrl)
      .map((a) => ({ mimeType: a.mimeType ?? 'image/png', dataUrl: a.dataUrl! }))
  }

  composeImagePayload(
    input: Pick<Prompt, 'attachments'>,
    serverId: string,
    hostResolvesRefs: boolean,
  ): PromptImagePayload {
    const refs: PromptImagePayload['refs'] = []
    const inline: PromptImagePayload['inline'] = []
    for (const attachment of input.attachments) {
      if (attachment.type !== 'image') continue
      const mimeType = attachment.mimeType ?? 'image/png'
      const storedByRunHost = !!attachment.hostPath
        && (!attachment.hostServerId || attachment.hostServerId === serverId)
      if (hostResolvesRefs && storedByRunHost) {
        refs.push({ mimeType, hostPath: attachment.hostPath!, name: attachment.name, width: attachment.width, height: attachment.height })
      } else if (attachment.dataUrl) {
        inline.push({ mimeType, dataUrl: attachment.dataUrl })
      }
    }
    return { refs, inline }
  }

  composeSessionMetadataContext(
    attachments: Attachment[],
    serverId: string,
    hostResolvesRefs: boolean,
  ): SessionMetadataGenerationContext | undefined {
    if (attachments.length === 0) return undefined
    const imagePayload = this.composeImagePayload({ attachments }, serverId, hostResolvesRefs)
    const context: SessionMetadataGenerationContext = {
      attachments: attachments.slice(0, 8).map((attachment) => ({
        name: attachment.name,
        type: attachment.type,
        mimeType: attachment.mimeType,
        size: attachment.size,
      })),
    }
    if (imagePayload.refs.length > 0) context.imageAttachmentRefs = imagePayload.refs
    if (imagePayload.inline.length > 0) context.imageAttachments = imagePayload.inline
    return context
  }
}

export function measureImageAttachments(attachments: Attachment[]): void {
  for (const attachment of attachments) {
    if (attachment.type !== 'image' || attachment.width || !attachment.dataUrl) continue
    const size = dataUrlPixelSize(attachment.dataUrl)
    if (!size) continue
    attachment.width = size.width
    attachment.height = size.height
  }
}

export function attachmentPromptPath(attachment: Attachment, serverId: string): string {
  if (serverId === LOCAL_SERVER_ID) return attachment.path
  if (
    attachment.hostPath &&
    (!attachment.hostServerId || attachment.hostServerId === serverId)
  ) {
    return attachment.hostPath
  }
  return attachment.name
}

export function composeFileRefs(attachments: Attachment[], serverId: string): PromptFileRef[] {
  return attachments.flatMap((attachment) => attachment.type === 'file' && attachment.hostPath
    && (!attachment.hostServerId || attachment.hostServerId === serverId)
    ? [{ mimeType: attachment.mimeType ?? 'application/octet-stream', hostPath: attachment.hostPath, name: attachment.name }]
    : [])
}

export function composeAttachmentContext(attachments: Attachment[], serverId: string): string {
  return attachments.map((attachment) => {
    const path = attachmentPromptPath(attachment, serverId)
    const annotationContext = attachment.type === 'design-selection' ? attachment.designData?.annotationContext : undefined
    if (annotationContext) {
      const parts = [`[Browser annotation: ${attachment.name}]`]
      if (attachment.hostPath) parts.push(`Annotated capture: ${attachment.hostPath}`)
      parts.push(annotationContext)
      return parts.join('\n')
    }
    return `[Attached ${attachment.type}: ${path}]`
  }).join('\n')
}
