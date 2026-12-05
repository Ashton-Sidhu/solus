import type { HostWaitState } from '@solus/contracts/host-socket'

export type HostReadiness = 'checking' | 'ready' | 'reconnecting' | 'unreachable' | 'refused' | 'gone'

export type LinkReadiness = Exclude<HostReadiness, 'gone'>

export type UnreachableReason = 'no-answer' | 'not-running' | 'no-address'

export type RefusedReason = 'auth' | 'identity-mismatch'

export const UNREACHABLE_AFTER_MS = 12_000

export const HOST_WAIT_GRACE_MS = 180_000

export interface HostReadinessState {
  readiness: HostReadiness
  away: boolean
  unreachableReason: UnreachableReason | null
  refusedReason: RefusedReason | null
  lastSeenAt: number | null
  waitState?: HostWaitState | null
  waitPhase?: string | null
}

export const CHECKING_HOST: HostReadinessState = { readiness: 'checking', away: false, unreachableReason: null, refusedReason: null, lastSeenAt: null }
export const GONE_HOST: HostReadinessState = { readiness: 'gone', away: true, unreachableReason: null, refusedReason: null, lastSeenAt: null }

export function isWaitingForHost(readiness: HostReadiness): boolean {
  return readiness === 'checking' || readiness === 'reconnecting'
}

export function isHostAvailable(state: Pick<HostReadinessState, 'readiness' | 'away'>): boolean {
  return state.readiness === 'ready' || (state.readiness === 'reconnecting' && !state.away)
}

export type HostReadinessAction = 'retry' | 'start' | 'pair-again'

export const HOST_READINESS_ACTION_LABELS = {
  retry: 'Reconnect',
  start: 'Start',
  'pair-again': 'Pair again',
} satisfies Record<HostReadinessAction, string>

export interface HostReadinessCopy {
  label: string
  headline: string
  detail: string | null
  action: HostReadinessAction | null
}

export function hostReadinessCopy(state: HostReadinessState, hostLabel: string, now = Date.now()): HostReadinessCopy {
  switch (state.readiness) {
    case 'ready':
      return { label: 'Online', headline: `${hostLabel} is online`, detail: null, action: null }
    case 'checking':
      if (state.waitState === 'updating') return { label: 'Updating', headline: `Updating ${hostLabel}`, detail: null, action: null }
      if (state.waitState === 'waking') return { label: 'Waking', headline: `Waking ${hostLabel}`, detail: null, action: null }
      return { label: 'Connecting', headline: `Connecting to ${hostLabel}`, detail: null, action: null }
    case 'reconnecting':
      if (state.waitState === 'updating') return { label: 'Updating', headline: `Updating ${hostLabel}`, detail: null, action: null }
      if (state.waitState === 'waking') return { label: 'Waking', headline: `Waking ${hostLabel}`, detail: null, action: null }
      return { label: 'Reconnecting', headline: `Reconnecting to ${hostLabel}`, detail: null, action: null }
    case 'gone':
      return { label: 'Removed', headline: 'This machine was removed', detail: null, action: null }
    case 'refused':
      return state.refusedReason === 'identity-mismatch'
        ? { label: 'Different server', headline: `A different server answered as ${hostLabel}`, detail: 'Pair again if this is the machine you mean.', action: 'pair-again' }
        : { label: 'Needs pairing', headline: `${hostLabel} needs pairing again`, detail: 'The host no longer accepts this device.', action: 'pair-again' }
    case 'unreachable':
      switch (state.unreachableReason) {
        case 'not-running':
          return { label: 'Not running', headline: `${hostLabel} is not running`, detail: null, action: 'start' }
        case 'no-address':
          return { label: 'No address', headline: `${hostLabel} has no address yet`, detail: null, action: null }
        default:
          return {
            label: 'Offline',
            headline: `${hostLabel} is offline`,
            detail: state.lastSeenAt === null
              ? 'Solus keeps trying.'
              : `Last seen ${lastSeenText(state.lastSeenAt, now)}. Solus keeps trying.`,
            action: 'retry',
          }
      }
  }
}

export function lastSeenText(at: number, now = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day ago' : `${days} days ago`
}
