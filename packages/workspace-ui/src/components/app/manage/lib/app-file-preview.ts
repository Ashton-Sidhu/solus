import type { AppFileView } from '@solus/contracts/apps'


export const PREVIEW_MAX_BYTES = 8 * 1024 * 1024

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml'])

export type FilePreviewKind = 'image' | 'pdf'

export function filePreviewKind(file: Pick<AppFileView, 'name' | 'type' | 'size'>): FilePreviewKind | null {
  if (file.size === 0 || file.size > PREVIEW_MAX_BYTES) return null
  const type = file.type.split(';')[0]!.trim().toLowerCase()
  if (IMAGE_TYPES.has(type)) return 'image'
  if (type === 'application/pdf' || (type === 'application/octet-stream' && file.name.toLowerCase().endsWith('.pdf'))) return 'pdf'
  return null
}
