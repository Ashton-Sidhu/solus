export function readUploadAttachmentId(id: string): { sessionId: string; path: string } | null {
  const separator = id.indexOf('/')
  if (!id.startsWith('upload:') || separator <= 7) return null
  try {
    return { sessionId: decodeURIComponent(id.slice(7, separator)), path: id.slice(separator + 1) }
  } catch {
    return null
  }
}
