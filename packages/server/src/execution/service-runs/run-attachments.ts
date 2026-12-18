import type { RunAttachment } from '@solus/contracts/service-runs'
import type { PromptImageRef } from '@solus/contracts/types'
import { storeAttachment } from '../../data/assets/attachment-store'
import { PROMPT_IMAGE_MIME_TYPES, promptWithFiles, type AttachedPrompt } from '../orchestration/prompt-attachments'

export async function attachedPrompt(prompt: string, attachments: readonly RunAttachment[], runId: string): Promise<AttachedPrompt> {
  const files: string[] = []
  const images: PromptImageRef[] = []
  for (const { name, mediaType, data } of attachments) {
    const hostPath = await storeAttachment(runId, { name, mime: mediaType, dataUrl: `data:${mediaType};base64,${data}` })
    if (PROMPT_IMAGE_MIME_TYPES.has(mediaType)) images.push({ mimeType: mediaType, hostPath, name })
    else files.push(hostPath)
  }
  const attached: AttachedPrompt = { prompt: promptWithFiles(prompt, files) }
  if (images.length > 0) attached.imageAttachmentRefs = images
  return attached
}
