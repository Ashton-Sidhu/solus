import type { AgentId } from '@solus/contracts/types'

export class SessionUnavailableError extends Error {
  constructor(readonly sessionId: string) {
    super(`Session ${sessionId} is no longer available`)
    this.name = 'SessionUnavailableError'
  }
}

export function unavailableSessionMessage(provider?: AgentId, options: { keepsPlan?: boolean } = {}): string {
  const reason = provider === 'claude-code' ? 'Claude removes session history after 30 days.' : 'The session no longer exists on its host.'
  return options.keepsPlan ? `${reason} The saved plan is still available.` : reason
}
