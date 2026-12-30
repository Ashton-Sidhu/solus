import type { NormalizedEvent } from '@solus/contracts/types'
import type { SessionTurnFailure } from '@solus/contracts/session-execution'
import { SeatRequiredError } from '../seats/seat-manager'
import { isAuthFailureMessage } from './auth-failure'

/** A run error that the provider itself classified. */
export class ProviderTurnError extends Error {
  constructor(message: string, readonly failure: SessionTurnFailure, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ProviderTurnError'
  }
}

export function failureOfErrorEvent({ kind, code }: Extract<NormalizedEvent, { type: 'error' }>): SessionTurnFailure {
  return { class: kind ?? 'provider_error', ...(code && { code }) }
}

export function failureOfRunError(error: Error): SessionTurnFailure {
  if (error instanceof ProviderTurnError) return error.failure
  return { class: error instanceof SeatRequiredError || isAuthFailureMessage(error.message) ? 'auth' : 'run_error' }
}
