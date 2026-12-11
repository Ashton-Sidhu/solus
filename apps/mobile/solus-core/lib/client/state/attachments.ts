import { mFallback, msg } from 'gt-react-native'
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from '../contracts/chatAttachment'

type MFunctionType = typeof mFallback


export function clampFileAttachmentUploadBytes(advertisedMaxUploadBytes: number): number {
  return Math.min(advertisedMaxUploadBytes, PROVIDER_SEND_TURN_MAX_FILE_BYTES)
}

export function formatAttachmentSize(
  sizeBytes: number,
  resolve: MFunctionType = mFallback,
): string {
  const kilobytes = Math.max(1, Math.ceil(sizeBytes / 1024))
  return kilobytes >= 1024
    ? resolve(msg('{size} MB', { size: (sizeBytes / (1024 * 1024)).toFixed(1) }))
    : resolve(msg('{size} KB', { size: kilobytes }))
}

export function fileAttachmentTooLargeMessage(
  name: string,
  maxUploadBytes: number,
  resolve: MFunctionType = mFallback,
): string {
  const size =
    maxUploadBytes >= 1024 * 1024 && maxUploadBytes % (1024 * 1024) === 0
      ? resolve(msg('{count} MB', { count: maxUploadBytes / (1024 * 1024) }))
      : maxUploadBytes >= 1024 && maxUploadBytes % 1024 === 0
        ? resolve(msg('{count} KB', { count: maxUploadBytes / 1024 }))
        : resolve(
            msg('{count, plural, one {{count} byte} other {{count} bytes}}', {
              count: maxUploadBytes,
            }),
          )
  return resolve(msg("''{name}'' exceeds the {size} attachment limit.", { name, size }))
}
