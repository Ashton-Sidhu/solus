import { sessionExecutionStatus, type SessionExecution } from '@solus/contracts/session-execution'
import { delegatedAttention, type AttentionState } from '../../../lib/sessionUtils'

export function executionAttention(execution: SessionExecution | undefined, unread: boolean): AttentionState {
  if (!execution) return unread ? 'unread' : null
  const status = sessionExecutionStatus(execution)
  if (status === 'awaiting_input') return execution.awaitingApproval ? 'approval' : 'awaiting'
  if (status === 'awaiting_plan') return 'awaiting_plan'
  if (execution.hasPendingQuestion) return 'awaiting'
  const delegated = delegatedAttention(execution)
  if (delegated) return delegated
  if (execution.needsUserAction) return 'action'
  if (status === 'rate_limited') return 'limited'
  if (status === 'failed' || status === 'dead') return unread ? 'error' : null
  if (status === 'connecting') return 'starting'
  if (status === 'running') return 'running'
  if (status === 'background') return 'background'
  return unread ? 'unread' : null
}
