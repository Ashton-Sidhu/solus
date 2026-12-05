import { AGENT_BIN } from '@solus/contracts/types'
import { findOnPath, getCliPath } from '../../cli-env'
import { createLogger } from '../../logger'
import { providerLoginConnected } from '../seats/seat-login'
import { isSeatProvider, type TurnSeat } from '../seats/seat-manager'
import type { AgentBackend } from './agent-backend'

const log = createLogger('main', 'reported-models.ts')

export async function refreshReportedModels(backend: AgentBackend, seat?: TurnSeat): Promise<void> {
  if (!backend.refreshModels) return
  if (!seat) {
    const bin = AGENT_BIN[backend.id]
    if (!bin || !findOnPath(bin, getCliPath())) return
    if (!isSeatProvider(backend.id) || !await providerLoginConnected(backend.id, null)) return
  }
  try {
    await backend.refreshModels(seat)
  } catch (error) {
    log.warn('agent_models_refresh_failed', { provider: backend.id, error: error instanceof Error ? error.message : String(error) })
  }
}
