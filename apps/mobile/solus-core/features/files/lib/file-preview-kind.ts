import { hostPathSegments, hostPathSeparator, isAbsoluteHostPath } from '@solus/contracts/host-path'
import { mediaTypeFor } from '@solus/contracts/media-types'


const MARKDOWN_FILE_PATTERN = /\.(?:md|markdown|mdx)$/i
const AUDIO_FILE_PATTERN = /\.(?:mp3|wav|ogg|oga|flac|aac|m4a|opus|aiff)$/i

export type FileMediaView = 'image' | 'video' | 'audio' | 'document'

export function isMarkdownFile(path: string): boolean {
  return MARKDOWN_FILE_PATTERN.test(path)
}

export function fileMediaView(path: string): FileMediaView | null {
  if (AUDIO_FILE_PATTERN.test(path)) return 'audio'
  const media = mediaTypeFor(path)
  if (!media) return null
  if (media.kind === 'image') return media.mime === 'image/svg+xml' ? 'document' : 'image'
  return media.kind === 'video' ? 'video' : 'document'
}

export function resolveMarkdownRelativePath(filePath: string, target: string): string {
  if (isAbsoluteHostPath(target) || target.startsWith('~')) return target
  const segments = hostPathSegments(filePath).slice(0, -1)
  for (const segment of hostPathSegments(target)) {
    if (segment === '.') continue
    if (segment === '..' && segments.length > 0 && segments.at(-1) !== '..') segments.pop()
    else segments.push(segment)
  }
  // oxlint-disable-next-line solus/host-path-separators
  const root = filePath.startsWith('/') ? '/' : filePath.startsWith('\\\\') ? '\\\\' : ''
  return root + segments.join(hostPathSeparator(filePath))
}
