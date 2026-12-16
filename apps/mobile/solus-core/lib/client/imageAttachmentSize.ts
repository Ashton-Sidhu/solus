type DownscalableImageMimeType = 'image/png' | 'image/jpeg'

export function downscalableImageMimeType(mimeType: string): DownscalableImageMimeType | null {
  const normalized = mimeType.toLowerCase()
  if (normalized === 'image/png') return 'image/png'
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'image/jpeg'
  return null
}
