import { z } from 'zod'
import type { SessionStatus } from './types'

export const sessionExecutionPhaseSchema = z.enum([
  'connecting', 'running', 'background', 'awaiting_input', 'awaiting_plan', 'rate_limited',
])

export const sessionTurnOutcomeSchema = z.enum(['completed', 'failed', 'interrupted', 'dead'])
export type SessionTurnOutcome = z.infer<typeof sessionTurnOutcomeSchema>

export const sessionTurnFailureSchema = z.object({
  class: z.enum(['auth', 'structured_output', 'provider_error', 'run_error'])
    .meta({ description: '`provider_error` is any other failure that the provider reported. `run_error` is a run that broke without a report from the provider.' }),
  code: z.string().optional().meta({ description: 'The code that the provider gave, unchanged.' }),
})
export type SessionTurnFailure = z.infer<typeof sessionTurnFailureSchema>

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
    /** Claude Code ends a failed turn as completed, so this does not depend on the outcome. */
    failure: sessionTurnFailureSchema.optional(),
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
