import { formatDeviceError, type DeviceErrorCode } from '@solus/contracts/device-types'

export class DeviceDomainError extends Error {
  constructor(readonly code: DeviceErrorCode, readonly detail: string, cause?: unknown) {
    super(formatDeviceError(code, detail), cause === undefined ? undefined : { cause })
  }
}

export function deviceErrorDetail(cause: unknown): string {
  if (cause instanceof DeviceDomainError) return cause.detail
  return cause instanceof Error ? cause.message : String(cause)
}
