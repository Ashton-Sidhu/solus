import { hostPathBaseName, isAbsoluteHostPath, UPLOAD_NAME_PREFIX } from './host-path'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from './rpc'

export const MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024

export const MAX_DIRECT_FILE_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024

export type MediaKind = 'image' | 'pdf' | 'video' | 'audio'

export interface MediaType {
  kind: MediaKind
  mime: string
}

const MEDIA_TYPE_BY_EXTENSION = new Map<string, MediaType>([
  ['png', { kind: 'image', mime: 'image/png' }],
  ['apng', { kind: 'image', mime: 'image/apng' }],
  ['jpg', { kind: 'image', mime: 'image/jpeg' }],
  ['jpeg', { kind: 'image', mime: 'image/jpeg' }],
  ['jfif', { kind: 'image', mime: 'image/jpeg' }],
  ['gif', { kind: 'image', mime: 'image/gif' }],
  ['webp', { kind: 'image', mime: 'image/webp' }],
  ['avif', { kind: 'image', mime: 'image/avif' }],
  ['bmp', { kind: 'image', mime: 'image/bmp' }],
  ['ico', { kind: 'image', mime: 'image/x-icon' }],
  ['svg', { kind: 'image', mime: 'image/svg+xml' }],
  ['pdf', { kind: 'pdf', mime: 'application/pdf' }],
  ['mp4', { kind: 'video', mime: 'video/mp4' }],
  ['m2t', { kind: 'video', mime: 'video/mp2t' }],
  ['m2ts', { kind: 'video', mime: 'video/mp2t' }],
  ['m4v', { kind: 'video', mime: 'video/mp4' }],
  ['mov', { kind: 'video', mime: 'video/quicktime' }],
  ['webm', { kind: 'video', mime: 'video/webm' }],
  ['mp3', { kind: 'audio', mime: 'audio/mpeg' }],
  ['wav', { kind: 'audio', mime: 'audio/wav' }],
  ['wave', { kind: 'audio', mime: 'audio/wav' }],
  ['m4a', { kind: 'audio', mime: 'audio/mp4' }],
  ['m4b', { kind: 'audio', mime: 'audio/mp4' }],
  ['m4r', { kind: 'audio', mime: 'audio/mp4' }],
  ['aac', { kind: 'audio', mime: 'audio/aac' }],
  ['flac', { kind: 'audio', mime: 'audio/flac' }],
  ['ogg', { kind: 'audio', mime: 'audio/ogg' }],
  ['oga', { kind: 'audio', mime: 'audio/ogg' }],
  ['opus', { kind: 'audio', mime: 'audio/ogg' }],
  ['weba', { kind: 'audio', mime: 'audio/webm' }],
])

const TEXT_MIME_BY_EXTENSION = new Map([
  ['txt', 'text/plain'],
  ['md', 'text/markdown'],
  ['json', 'application/json'],
  ['yaml', 'text/yaml'],
  ['toml', 'text/toml'],
])

function extensionOf(path: string): string {
  const leaf = hostPathBaseName(path)
  const dot = leaf.lastIndexOf('.')
  return dot > 0 ? leaf.slice(dot + 1).toLowerCase() : ''
}

export const VIDEO_FILE_EXTENSIONS: readonly string[] = Object.freeze(
  [...MEDIA_TYPE_BY_EXTENSION].filter(([, type]) => type.kind === 'video').map(([extension]) => extension),
)

export const IMAGE_FILE_EXTENSIONS: readonly string[] = Object.freeze(
  [...MEDIA_TYPE_BY_EXTENSION].filter(([, type]) => type.kind === 'image').map(([extension]) => extension),
)

export function mediaTypeFor(path: string): MediaType | null {
  return MEDIA_TYPE_BY_EXTENSION.get(extensionOf(path)) ?? null
}

export function mimeTypeFor(path: string): string | undefined {
  const extension = extensionOf(path)
  return MEDIA_TYPE_BY_EXTENSION.get(extension)?.mime ?? TEXT_MIME_BY_EXTENSION.get(extension)
}

export function isRasterImage(path: string): boolean {
  const type = mediaTypeFor(path)
  return type?.kind === 'image' && type.mime !== 'image/svg+xml'
}

const GENERIC_MIME_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream'])
const GENERIC_IMAGE_MIME_TYPES = new Set([...GENERIC_MIME_TYPES, 'application/unknown'])
const EXTENSION_GUESSED_VIDEO_TYPES = new Set(['video/mp2t', 'video/vnd.dlna.mpeg-tts'])

function normalizedMimeType(mimeType?: string | null): string {
  return mimeType?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
}

export function videoMimeType(file: { name: string; mimeType?: string | null }): string | null {
  const mimeType = normalizedMimeType(file.mimeType)
  if (mimeType.startsWith('video/') && !EXTENSION_GUESSED_VIDEO_TYPES.has(mimeType)) return mimeType
  if (!GENERIC_MIME_TYPES.has(mimeType) && !EXTENSION_GUESSED_VIDEO_TYPES.has(mimeType)) return null
  const type = mediaTypeFor(file.name)
  return type?.kind === 'video' ? type.mime : null
}

export const DNG_MIME_TYPE = 'image/x-adobe-dng'

const DNG_MIME_TYPES = new Set(['image/dng', 'image/x-dng', DNG_MIME_TYPE])

export function isDngFile(file: { name: string; mimeType?: string | null }): boolean {
  if (file.name.toLowerCase().endsWith('.dng')) return true
  return DNG_MIME_TYPES.has(normalizedMimeType(file.mimeType))
}

const HEIC_MIME_TYPES = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'])

export function isHeicFile(file: { name: string; mimeType?: string | null }): boolean {
  if (/\.(heic|heif)$/i.test(file.name)) return true
  return HEIC_MIME_TYPES.has(normalizedMimeType(file.mimeType))
}

export function heicJpegName(name: string): string {
  return /\.(heic|heif)$/i.test(name) ? name.replace(/\.(heic|heif)$/i, '.jpg') : `${name}.jpg`
}

export interface AttachmentKind {
  type: 'image' | 'file'
  mimeType: string
  isVideo: boolean
}

export function attachmentKind(file: { name: string; mimeType?: string | null }): AttachmentKind {
  const video = videoMimeType(file)
  if (video) return { type: 'file', mimeType: video, isVideo: true }
  if (isDngFile(file)) return { type: 'file', mimeType: DNG_MIME_TYPE, isVideo: false }
  if (isHeicFile(file)) {
    const mimeType = file.mimeType && HEIC_MIME_TYPES.has(file.mimeType) ? file.mimeType : 'image/heic'
    return { type: 'file', mimeType, isVideo: false }
  }
  const declared = normalizedMimeType(file.mimeType)
  if (declared === 'image/apng' || (GENERIC_IMAGE_MIME_TYPES.has(declared) && mediaTypeFor(file.name)?.mime === 'image/apng')) {
    return { type: 'image', mimeType: 'image/apng', isVideo: false }
  }
  const mimeType = file.mimeType || 'application/octet-stream'
  return { type: mimeType.startsWith('image/') ? 'image' : 'file', mimeType, isVideo: false }
}

export function attachmentSizeLimit(kind: AttachmentKind, directFileUploadBytes?: number): number {
  if (kind.type === 'file' && directFileUploadBytes) return directFileUploadBytes
  return kind.isVideo ? MAX_VIDEO_UPLOAD_BYTES : MAX_ATTACHMENT_UPLOAD_BYTES
}

export function landedAttachmentKind(kind: AttachmentKind, name: string, hostPath: string): AttachmentKind {
  if (!isHeicFile({ name, mimeType: kind.mimeType })) return kind
  if (mediaTypeFor(hostPath)?.mime !== 'image/jpeg') return kind
  return { type: 'image', mimeType: 'image/jpeg', isVideo: false }
}

export function storedAttachmentImageMime(hostPath: string, file?: { name: string; mimeType?: string | null }): string | null {
  if (!isAbsoluteHostPath(hostPath)) return null
  const stored = mediaTypeFor(hostPath)
  if (stored?.kind !== 'image' || stored.mime === 'image/svg+xml') return null
  const declared = normalizedMimeType(file?.mimeType)
  if (declared === stored.mime || (stored.mime === 'image/apng' && declared === 'image/png')) return stored.mime
  if (GENERIC_IMAGE_MIME_TYPES.has(declared)) return UPLOAD_NAME_PREFIX.test(hostPathBaseName(hostPath)) ? stored.mime : null
  return stored.mime === 'image/jpeg' && file && isHeicFile(file) ? stored.mime : null
}

export function imageMimeTypeFromBytes(bytes: Uint8Array): string | null {
  const startsWith = (signature: readonly number[], offset = 0) =>
    signature.every((byte, index) => bytes[offset + index] === byte)
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (
    startsWith([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWith([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  )
    return 'image/gif'
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8))
    return 'image/webp'
  return null
}
