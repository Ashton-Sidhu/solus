export const PROVIDER_SEND_TURN_MAX_INPUT_CHARS = 120_000

export const PROVIDER_SEND_TURN_MAX_ATTACHMENTS = 100

export const PROVIDER_SEND_TURN_MAX_IMAGE_BYTES = 10 * 1024 * 1024

export const PROVIDER_SEND_TURN_MAX_FILE_BYTES = 50 * 1024 * 1024

export const PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES = [
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const

const PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPE_SET = new Set<string>(
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
)

export function isProviderSendTurnSupportedImageMimeType(mimeType: string): boolean {
  return PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPE_SET.has(mimeType.toLowerCase())
}
