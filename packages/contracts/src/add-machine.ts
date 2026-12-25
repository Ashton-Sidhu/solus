import { z } from 'zod'
import type { SystemAlertTarget } from './notifications'
import type { HostOperatingSystem, SetupAgent } from './types'


export interface AddMachineAsk {
  hint?: string
  url?: string
  sshTarget?: string
  identityFile?: string
  reason: string
}

export type AddMachineWay = 'ssh' | 'approve' | 'code'

export type AddMachineOutcome =
  | { status: 'added'; hostId: string; way: AddMachineWay }
  | { status: 'declined' }

export function addMachineOutcomeAnswers(outcome: AddMachineOutcome): Record<string, string> {
  return outcome.status === 'added'
    ? { status: 'added', hostId: outcome.hostId, way: outcome.way }
    : { status: 'declined' }
}

export function readAddMachineOutcome(answers: Record<string, string>): AddMachineOutcome | null {
  if (answers.status === 'declined') return { status: 'declined' }
  const way = answers.way
  if (answers.status !== 'added' || !answers.hostId || (way !== 'ssh' && way !== 'approve' && way !== 'code')) return null
  return { status: 'added', hostId: answers.hostId, way }
}

export interface HostProvidersAsk {
  hostId: string
  hostName: string
  provider: SetupAgent
  reason: string
}

export function hostProvidersSkipAnswers() {
  return { status: 'skipped' as const }
}

export interface PairApprovalRequest {
  requestId: string
  checkCode: string
  deviceLabel: string
  fromAddress: string
  requestedAt: number
  expiresAt: number
}

export type PairApprovalDecision = 'approve' | 'deny'

export const pairApprovalStartRequestSchema = z.object({
  deviceLabel: z.string().trim().min(1).max(64),
  checkCode: z.string().trim().length(9),
  replacesSessionToken: z.string().min(1).max(512).optional(),
}).strict()
export type PairApprovalStartRequest = z.infer<typeof pairApprovalStartRequestSchema>

export interface PairApprovalStart {
  requestId: string
  expiresAt: number
  waitToken: string
}

export const pairApprovalWaitRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
  waitToken: z.string().min(1).max(256),
}).strict()
export type PairApprovalWaitRequest = z.infer<typeof pairApprovalWaitRequestSchema>

export type PairApprovalWait =
  | { status: 'pending' }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'approved'; sessionToken: string; hostId: string; os?: HostOperatingSystem; identityKey?: string }

const PAIR_APPROVAL_ALERT_SOURCE = 'pair-approval:'

export function pairApprovalAlertTarget(serverId: string, requestId: string): SystemAlertTarget {
  return { sourceId: `${PAIR_APPROVAL_ALERT_SOURCE}${serverId}`, eventId: requestId }
}

export function pairApprovalOfAlert(target: SystemAlertTarget): { serverId: string; requestId: string } | null {
  if (!target.sourceId.startsWith(PAIR_APPROVAL_ALERT_SOURCE)) return null
  const serverId = target.sourceId.slice(PAIR_APPROVAL_ALERT_SOURCE.length)
  return serverId ? { serverId, requestId: target.eventId } : null
}

export const PAIR_APPROVAL_TTL_MS = 5 * 60 * 1000
export const PAIR_APPROVAL_WAIT_MS = 25 * 1000
export const PAIR_APPROVAL_MAX_OPEN = 5

export const CHECK_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

export function formatCheckCode(pick: (n: number) => number): string {
  let code = ''
  for (let i = 0; i < 8; i++) code += CHECK_CODE_ALPHABET[pick(CHECK_CODE_ALPHABET.length)]
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

export function normalizeCheckCode(value: string): string | null {
  const compact = value.trim().toUpperCase().replace(/[\s-]/g, '')
  if (compact.length !== 8 || [...compact].some((char) => !CHECK_CODE_ALPHABET.includes(char))) return null
  return `${compact.slice(0, 4)}-${compact.slice(4)}`
}
