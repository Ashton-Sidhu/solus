import type { Message } from '@solus/contracts/types'
import { messageReplyImages, replyImage, toolResultImages, type ReplyImage } from '@solus/client-core/reply-images'
import { viewedImagePath, workspaceRelativeImagePath } from '@solus/client-core/viewed-workspace-image'
import { hostPathBaseName, hostPathKey, joinHostPath } from '@solus/contracts/host-path'
import { snapshotHref } from '../../browser/lib/snapshot-card'
import { hostPathHref } from '../../media/lib/media-request'

export function messageImages(message: Message): ReplyImage[] {
  if (message.artifact?.kind === 'image' && message.artifact.path) return [replyImage(message.artifact.path)]
  return message.role === 'tool' ? [] : messageReplyImages(message)
}

export function toolRowImages(tool: Message) {
  if (tool.toolStatus === 'running') return []
  return toolResultImages(tool.toolImages).map(({ href, label }) => ({ href, name: label }))
}

export function workspaceImagePreviews(paths: readonly string[]) {
  return paths.map((hostPath) => ({ hostPath, href: hostPathHref(hostPath), name: hostPathBaseName(hostPath) }))
}

export function toolGroupViewedImages(tools: readonly Message[], cwd: string | undefined): string[] {
  if (!cwd) return []
  const paths = new Map<string, string>()
  for (const tool of tools) {
    const viewed = viewedImagePath(tool.toolName, tool.toolInput, tool.toolStatus)
    const relative = viewed && workspaceRelativeImagePath(viewed, cwd)
    if (!relative) continue
    const path = joinHostPath(cwd, relative)
    const key = hostPathKey(path)
    if (!paths.has(key)) paths.set(key, path)
  }
  return [...paths.values()]
}

export function galleryHrefs(messages: Message[]): string[] {
  return messages.flatMap((message) =>
    message.browserSnapshot
      ? [snapshotHref(message.browserSnapshot)]
      : messageImages(message).map((image) => image.href))
}

export function hasGallerySlides(messages: Message[]): boolean {
  return messages.some((message) => !!message.browserSnapshot || messageImages(message).length > 0)
}
