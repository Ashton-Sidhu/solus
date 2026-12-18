import { z } from 'zod'
import type { SessionStatus } from './types'

export const sessionExecutionPhaseSchema = z.enum([
  'connecting', 'running', 'background', 'awaiting_input', 'awaiting_plan', 'rate_limited',
])
export type SessionExecutionPhase = z.infer<typeof sessionExecutionPhaseSchema>

export const sessionTurnOutcomeSchema = z.enum(['completed', 'failed', 'interrupted', 'dead'])
export type SessionTurnOutcome = z.infer<typeof sessionTurnOutcomeSchema>

export const delegatedRequestSchema = z.enum(['question', 'permission', 'plan', 'action'])

export const sessionExecutionSchema = z.strictObject({
  revision: z.number().int().positive(),
  current: z.strictObject({
    runId: z.string(),
    phase: sessionExecutionPhaseSchema,
    startedAt: z.number(),
    waitingForAgents: z.literal(true).optional(),
    rateLimitResetsAt: z.number().optional(),
  }).nullable(),
  lastTurn: z.strictObject({
    runId: z.string(),
    outcome: sessionTurnOutcomeSchema,
    startedAt: z.number(),
    endedAt: z.number(),
  }).nullable(),
  hasPendingQuestion: z.literal(true).optional(),
  needsUserAction: z.literal(true).optional(),
  awaitingApproval: z.literal(true).optional(),
  delegatedRequest: delegatedRequestSchema.optional(),
})
export type SessionExecution = z.infer<typeof sessionExecutionSchema>
export type DelegatedRequest = NonNullable<SessionExecution['delegatedRequest']>

export function sessionRunKey(execution: SessionExecution | undefined): string {
  return `${execution?.current?.runId ?? ''}:${execution?.lastTurn?.runId ?? ''}`
}

export function sessionExecutionStatus(execution: SessionExecution): SessionStatus {
  return execution.current?.phase ?? execution.lastTurn?.outcome ?? 'idle'
}
