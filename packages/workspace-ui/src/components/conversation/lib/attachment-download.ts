import type { Attachment } from '@solus/contracts/types'
import { hostPathBaseName, UPLOAD_NAME_PREFIX } from '@solus/contracts/host-path'
import { MAX_VIDEO_UPLOAD_BYTES } from '@solus/contracts/media-types'
import { saveSignedUrl, type SaveOutcome } from '../../../lib/signed-file-download'
import { resolveHostMediaUrl, type HostMediaRequest } from '../../../lib/host-media-url.svelte'
import { downloadBlob } from '../../work/lib/work-export'

export function attachmentDownloadName(attachment: Pick<Attachment, 'name' | 'path' | 'hostPath'>): string {
  if (attachment.name.trim()) return attachment.name
  const leaf = hostPathBaseName(attachment.hostPath ?? attachment.path).replace(UPLOAD_NAME_PREFIX, '')
  return leaf || 'attachment'
}

export async function downloadHostFile(request: HostMediaRequest, fileName: string): Promise<SaveOutcome> {
  const url = await resolveHostMediaUrl(request)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Couldn't download ${fileName}: the host answered ${response.status}.`)
  if (Number(response.headers.get('Content-Length')) > MAX_VIDEO_UPLOAD_BYTES) {
    await response.body?.cancel()
    return saveSignedUrl(await resolveHostMediaUrl({ ...request, name: fileName, download: true }), fileName)
  }
  downloadBlob(fileName, await response.blob())
  return 'started'
}
