import type { SolusApiErrorCode } from '@solus/contracts/solus-api'

export class SolusApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 412 | 413 | 428 | 429 | 500 | 501 | 503,
    readonly code: SolusApiErrorCode,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message)
    this.name = 'SolusApiError'
  }
}
