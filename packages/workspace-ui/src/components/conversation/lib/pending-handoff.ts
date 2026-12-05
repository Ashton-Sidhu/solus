import type { AgentId, Session } from '@solus/contracts/types'

export function pendingHandoffProvider(session: Pick<Session, 'run' | 'threadProvider'>): AgentId | null {
  const picked = session.run.provider
  const thread = session.threadProvider
  return picked && thread && picked !== thread ? picked : null
}
