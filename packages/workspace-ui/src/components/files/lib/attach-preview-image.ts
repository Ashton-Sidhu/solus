import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { serverConnections } from '@solus/client-core/server-connections'
import { imageMimeTypeFromBytes, mediaTypeFor } from '@solus/contracts/media-types'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { resolveHostMediaUrl, type HostMediaRequest } from '../../../lib/host-media-url.svelte'
import { attachmentUploads, uploadFileObjects } from '../../input/lib/attachment-uploads.svelte'

export async function attachPreviewImage(
  workspace: WorkspaceContext,
  sourceId: string,
  source: { src: string; name: string; hostRequest: HostMediaRequest | null },
  signal: AbortSignal,
): Promise<void> {
  if (!workspace.runFor(sourceId)) return
  const prompt = workspace.inputFor(sourceId)
  const serverId = workspace.serverIdFor(sourceId)
  if (source.hostRequest && !source.hostRequest.github && serverConnections.resolveId(source.hostRequest.serverId) !== serverId) {
    throw new Error('Open a chat on the image host to attach this image.')
  }
  if (!source.hostRequest && !/^(https?:\/\/|data:image\/|blob:)/i.test(source.src)) {
    throw new Error('The image source is unavailable.')
  }
  const context = workspace.ctxFor(sourceId)
  const api = workspace.apiFor(sourceId)
  const connection = serverConnections.connectionFor(serverId)
  const generation = connection?.supervisor.sessionGeneration
  const isCurrent = () => {
    if (signal.aborted || workspace.focusedSourceId !== sourceId || !workspace.runFor(sourceId)
      || workspace.inputFor(sourceId) !== prompt || workspace.serverIdFor(sourceId) !== serverId
      || serverConnections.connectionFor(serverId) !== connection
      || connection?.supervisor.sessionGeneration !== generation) return false
    const current = workspace.ctxFor(sourceId)
    return current.session.sessionId === context.session.sessionId
      && current.session.draftId === context.session.draftId
  }

  await attachmentUploads.prepare(serverId, context, async () => {
    const url = source.hostRequest ? await resolveHostMediaUrl(source.hostRequest) : source.src
    if (!isCurrent()) return
    const response = await fetch(url, { signal, credentials: source.hostRequest ? 'same-origin' : 'omit' })
    const blob = await readPreviewImageBytes(response)
    if (!isCurrent()) return
    if (!blob.size || blob.size > MAX_ATTACHMENT_UPLOAD_BYTES) {
      throw new Error('The image is empty or exceeds the 10 MB attachment limit.')
    }
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const mime = imageMimeTypeFromBytes(bytes)
      ?? (blob.type.startsWith('image/') ? blob.type : mediaTypeFor(source.name)?.mime)
    if (!mime?.startsWith('image/')) throw new Error('The image format is unavailable.')
    const extension = mime.split('/')[1].split('+')[0]
    const name = source.name === 'Media' ? `image.${extension}` : mediaTypeFor(source.name) ? source.name : `${source.name}.${extension}`
    const id = `preview-image:${bytesToHex(sha256(bytes))}`
    if (!isCurrent() || prompt.attachments.some((item) => item.id === id && !item.needsReattach)) return
    const [attachment] = await uploadFileObjects(api, context, serverId, [new File([blob], name, { type: mime })])
    if (!isCurrent()) return
    const previous = prompt.attachments.findIndex((item) => item.id === id)
    if (previous === -1) workspace.addAttachments([{ ...attachment, id }], sourceId)
    else if (prompt.attachments[previous].needsReattach) prompt.attachments[previous] = { ...attachment, id }
  })
}

async function readPreviewImageBytes(response: Response): Promise<Blob> {
  if (!response.ok) throw new Error('The image is not available.')
  if (Number(response.headers.get('content-length')) > MAX_ATTACHMENT_UPLOAD_BYTES) {
    throw new Error('Images can be up to 10 MB each.')
  }
  if (!response.body) throw new Error('The image is empty.')
  let length = 0
  const bounded = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      length += chunk.byteLength
      if (length > MAX_ATTACHMENT_UPLOAD_BYTES) throw new Error('Images can be up to 10 MB each.')
      controller.enqueue(chunk)
    },
  }))
  return new Response(bounded, { headers: response.headers }).blob()
}
