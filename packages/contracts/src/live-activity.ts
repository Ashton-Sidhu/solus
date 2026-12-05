import { z } from 'zod'
import type { SessionStatus } from './types'
import { agentActivityCardSchema, apnsEnvironmentSchema, liveActivityPushTokenSchema, type AgentActivityRow } from './uplink'

export type AgentActivityRowStatus = Pick<AgentActivityRow, 'phase' | 'status'>

export function agentActivityRowStatus(status: SessionStatus): AgentActivityRowStatus {
  switch (status) {
    case 'awaiting_plan':
      return { phase: 'waiting_for_approval', status: 'Approval' }
    case 'awaiting_input':
      return { phase: 'waiting_for_input', status: 'Input' }
    case 'connecting':
    case 'running':
      return { phase: 'running', status: 'Working' }
    case 'background':
      return { phase: 'running', status: 'Background' }
    case 'rate_limited':
      return { phase: 'limited', status: 'Rate limited' }
    case 'failed':
    case 'dead':
      return { phase: 'failed', status: 'Failed' }
    case 'idle':
    case 'completed':
    case 'interrupted':
      return { phase: 'completed', status: 'Done' }
  }
}

export const liveActivityRegistrationSchema = z.object({
  pushToken: liveActivityPushTokenSchema,
  environment: apnsEnvironmentSchema,
  generation: z.number().int().nonnegative(),
  card: agentActivityCardSchema,
  hostId: z.string().min(1).max(200),
})
export type LiveActivityRegistration = z.infer<typeof liveActivityRegistrationSchema>
