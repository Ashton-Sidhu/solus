import { githubMediaFetchUrl } from '@solus/contracts/github-media'
import { isWindowsHostPath } from '@solus/contracts/host-path'
import type { fileDrag } from '../../../lib/file-drag'
import type { FilePreviewRequest } from '../../../lib/filePreview'
import type { HostMediaRequest } from '../../../lib/host-media-url.svelte'
import type { MediaGalleryImage } from './media-gallery'
import type { MediaKind } from './media-source.svelte'
import { markdownAssetId, markdownImageFileName, markdownImagePath, type MarkdownImageContext } from '../../conversation/lib/markdown-image'

export function mediaRequest(href: string, source: FilePreviewRequest['source'], hostPath?: string): HostMediaRequest | null {
  const serverId = source?.serverId
  if (!serverId) return null
  const { ctx, cwd, repository } = source
  const path = hostPath ?? markdownImagePath(href, cwd)
  if (path) return { serverId, ctx, path }
  const assetId = markdownAssetId(href)
  if (assetId) return { serverId, ctx, assetId }
  return githubMediaFetchUrl(href) ? { serverId, github: { url: href, repository } } : null
}

export function mediaLocation(context: MarkdownImageContext | undefined): NonNullable<FilePreviewRequest['source']> {
  return {
    serverId: context?.serverId(),
    cwd: context?.cwd(),
    ctx: context?.ctx(),
    repository: context?.repository?.(),
  }
}

export interface OpenedMedia {
  href: string
  name: string
  kind: MediaKind
  images?: MediaGalleryImage[]
  location: FilePreviewRequest['source']
}

export function mediaPreview({ href, name, kind, images = [], location }: OpenedMedia): FilePreviewRequest {
  const names = images.map((image): [string, string] => [image.href, image.name || mediaName(image.href, 'image')])
  return {
    path: href,
    mediaKind: kind,
    gallery: images.map((image) => image.href),
    imageNames: new Map([...names, [href, name || mediaName(href, kind)]]),
    source: location,
  }
}

export function hostPathHref(hostPath: string): string {
  return isWindowsHostPath(hostPath) ? hostPath : `file://${encodeURI(hostPath).replace(/[?#]/g, encodeURIComponent)}`
}

export function mediaDragSource(request: HostMediaRequest | null, url: string | null, name: string | null): ReturnType<Parameters<typeof fileDrag>[1]> {
  if (request?.path) return { serverId: request.serverId, ctx: request.ctx, path: request.path }
  if (request?.assetId) return { serverId: request.serverId, ctx: request.ctx, assetId: request.assetId }
  if (!url || !/^(?:data:image\/|blob:|https?:\/\/)/i.test(url)) return null
  return { imageUrl: url, name: /^(?:data:|blob:)/i.test(url) ? undefined : name ?? undefined }
}

export function mediaName(href: string, kind: MediaKind): string {
  const fileName = /^\s*data:/i.test(href) ? null : markdownImageFileName(href, null, markdownAssetId(href))
  return fileName?.includes('.') ? fileName : kind === 'video' ? 'Video' : 'Image'
}
