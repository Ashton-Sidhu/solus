import type { AgentId } from '@solus/contracts/types'
import type { Attribution } from '@solus/contracts/user'
import { ANY_ORGANIZATION } from '../../../admission/principal'
import { getSessionRecord } from '../../../data/sessions/session-records'
import { agentAttribution } from '../../../data/stored-attribution'
import { hostUser, isHostUserKey } from '../../../host/host-user'

export async function toolAgentAttribution(ctx: { sessionId?: string; agentProvider?: AgentId } | undefined, title?: string): Promise<Attribution> {
  const agent = agentAttribution(ctx?.sessionId, ctx?.agentProvider)
  if (agent.kind !== 'agent') return agent
  if (title) agent.title = title
  const record = ctx?.sessionId ? await getSessionRecord(ANY_ORGANIZATION, ctx.sessionId) : null
  const user = record && isHostUserKey(record.ownerKey) ? hostUser() : null
  if (user) agent.for = user
  return agent
}
