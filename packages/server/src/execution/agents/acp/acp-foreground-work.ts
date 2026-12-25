import { AcpRequestError } from './acp-connection'
import type { AcpPromptUsage } from './acp-protocol'
import type { AcpV2State } from './acp-v2-protocol'

export interface AcpForegroundEnd {
  usage: AcpPromptUsage | null
  error: Error | null
}

export class AcpForegroundWork {
  isActive = false

  report(state: AcpV2State): AcpForegroundEnd | null {
    if (state.state === 'running' || state.state === 'requires_action') this.isActive = true
    if (state.state !== 'idle' || !this.isActive) return null
    this.isActive = false
    return {
      usage: state.usage ?? null,
      error: state.stopReason === 'error'
        ? new AcpRequestError('session/prompt', state.error?.code ?? -32603, state.error?.message || 'The agent stopped with an error.', state.error?.data)
        : null,
    }
  }
}
