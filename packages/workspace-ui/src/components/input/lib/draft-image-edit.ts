import type { Attachment } from '@solus/contracts/types'
import { readFileDataUrl } from './attachment-upload'
import { attachmentUploads } from './attachment-uploads.svelte'

/** Keep the original attachment until both rendering and upload succeed. The
 * upload registry makes a send that already took the draft wait for the edit. */
export async function saveDraftImageEdit(options: {
  attachment: Attachment
  attachments: Attachment[]
  serverId: string
  render: () => Promise<Blob>
  upload: (name: string, dataUrl: string) => Promise<string | undefined>
  isCurrent: () => boolean
}): Promise<void> {
  const { attachment, attachments, serverId, render, upload, isCurrent } = options
  if (!attachments.includes(attachment) || attachmentUploads.stateFor(attachment.id)) {
    throw new Error('This image is no longer ready to edit.')
  }

  const result = await attachmentUploads.hold(attachment.id, 0, async () => {
    const blob = await render()
    const dataUrl = await readFileDataUrl(blob)
    const name = `${attachment.name.replace(/\.[^.]+$/, '')}.png`
    if (!isCurrent() || !attachmentUploads.stateFor(attachment.id)) {
      throw new Error('The draft changed. Open the image again to edit it.')
    }
    const hostPath = await upload(name, dataUrl)
    if (!isCurrent() || !attachmentUploads.stateFor(attachment.id)) {
      throw new Error('The draft changed. Open the image again to edit it.')
    }
    const edited: Attachment = {
      id: attachment.id,
      type: 'image',
      name,
      path: hostPath ?? name,
      hostPath,
      hostServerId: serverId,
      mimeType: 'image/png',
      dataUrl,
      size: blob.size,
    }
    const index = attachments.indexOf(attachment)
    if (index >= 0) attachments[index] = edited
    return edited
  })
  if (result.status === 'cancelled') throw new Error('The image was removed.')
}
