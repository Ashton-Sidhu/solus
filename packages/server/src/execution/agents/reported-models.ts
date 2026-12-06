import type { Seat } from '@solus/contracts/seats'
import { AGENT_BIN, type AgentId, type AgentMetadata } from '@solus/contracts/types'
import { findOnPath, getCliPath } from '../../cli-env'
import { createLogger } from '../../logger'
import { providerLoginConnected } from '../seats/seat-login'
import { isSeatProvider, type SeatStore, type TurnSeat } from '../seats/seat-manager'
import type { AgentBackend } from './agent-backend'

const log = createLogger('main', 'reported-models.ts')

export type CatalogSeats = Pick<SeatStore, 'connectedSeat' | 'homePathOf'>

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

export function catalogSeatOf(seats: CatalogSeats, seat: Seat, provider: AgentId): TurnSeat | undefined {
  if (seat.kind === 'host-login' || !isSeatProvider(provider)) return undefined
  return seats.connectedSeat(seat, provider) ?? { seat, provider, home: seats.homePathOf(seat, provider) }
}

export function seatMetadata(backend: AgentBackend, seats: CatalogSeats, seat: Seat): AgentMetadata {
  return backend.metadataFor ? backend.metadataFor(catalogSeatOf(seats, seat, backend.id)) : backend.metadata
}

export function forgetSeatModels(backend: AgentBackend, seats: CatalogSeats, seat: Seat): void {
  if (seat.kind !== 'user' || !backend.forgetModels || !isSeatProvider(backend.id)) return
  backend.forgetModels({ seat, provider: backend.id, home: seats.homePathOf(seat, backend.id) })
}

export async function refreshSeatModels(backends: readonly AgentBackend[], seats: CatalogSeats, seat: Seat): Promise<void> {
  if (seat.kind === 'host-login') {
    await Promise.all(backends.map((backend) => refreshReportedModels(backend)))
    return
  }
  await Promise.all(backends.flatMap((backend) => {
    if (!backend.refreshModels || !isSeatProvider(backend.id)) return []
    const turnSeat = seats.connectedSeat(seat, backend.id)
    return turnSeat ? [refreshReportedModels(backend, turnSeat)] : []
  }))
}
