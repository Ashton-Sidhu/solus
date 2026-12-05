import type { SessionSyncFailure } from './rpc'


export type SessionContinuationFailure =
  | SessionSyncFailure
  | 'target-unreachable'
  | 'background-work'

export type SessionContinuationStep = 'checkpoint' | 'transfer' | 'sync'

export type SessionContinuation =
  | { state: 'pending'; targetHostId: string; targetLabel: string; acceptedAt: number; questionId?: string; nextPrompt?: string }
  | { state: 'continuing'; targetHostId: string; targetLabel: string; step: SessionContinuationStep }
  | { state: 'continued'; targetHostId: string; targetLabel: string; at: number }
  | { state: 'failed'; targetHostId: string; targetLabel: string; reason: SessionContinuationFailure; message: string }

export type SessionContinuationState = SessionContinuation['state']

export interface SessionContinuationTarget {
  hostId: string
  label: string
  os: 'macos' | 'windows' | 'linux' | null
  reason: string | null
}

export interface SessionContinuationTargetsRequest { sessionId: string }
export interface SessionContinuationTargetsResult {
  targets: SessionContinuationTarget[]
  stayingChangedFiles?: number
}

export interface SessionContinueRequest {
  sessionId: string
  targetHostId: string
  questionId?: string
  nextPrompt?: string
}

export interface SessionContinueCancelRequest { sessionId: string }
export interface SessionContinuationDismissRequest { sessionId: string }

export interface SessionRepositoryReceiveRequest {
  sessionId: string
  size: number
  head: string
}

export interface SessionRepositoryReceiveResult { transferId: string; uploadSecret: string }

export interface SessionNewerCopyRequest {
  sessionId: string
  hostId: string
}

export interface ContinueHostAsk {
  chosenHostId?: string
  reason?: string
  targets: SessionContinuationTarget[]
}

export type ContinueHostAnswer =
  | { status: 'chosen'; hostId: string }
  | { status: 'declined' }

export function continueHostAnswers(answer: ContinueHostAnswer): Record<string, string> {
  return answer.status === 'declined' ? { status: 'declined' } : { status: 'chosen', hostId: answer.hostId }
}

export function parseContinueHostAnswers(answers: Readonly<Record<string, string>>): ContinueHostAnswer | null {
  if (answers.status === 'declined') return { status: 'declined' }
  if (answers.status === 'chosen' && answers.hostId) return { status: 'chosen', hostId: answers.hostId }
  return null
}

export const CONTINUE_HOST_LABEL_KEY = 'hostLabel'

export function continueHostOutcome(
  answers: Readonly<Record<string, string>>,
  targets: readonly SessionContinuationTarget[] = [],
): { kind: 'chosen'; label: string } | { kind: 'declined' } | null {
  if (Object.keys(answers).some((key) => key !== 'status' && key !== 'hostId' && key !== CONTINUE_HOST_LABEL_KEY)) return null
  const answer = parseContinueHostAnswers(answers)
  if (!answer) return null
  if (answer.status === 'declined') return { kind: 'declined' }
  const label = targets.find((target) => target.hostId === answer.hostId)?.label ?? answers[CONTINUE_HOST_LABEL_KEY] ?? answer.hostId
  return { kind: 'chosen', label }
}

