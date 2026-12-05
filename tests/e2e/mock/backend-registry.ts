import { MockAgentBackend } from './mock-backend'
import { createReplayBackend } from '@solus/server/execution/agents/replay/replay-gate'
import type { AgentBackend } from '@solus/server/execution/agents/agent-backend'
import type { AgentId } from '@solus/contracts/types'

export function createBackends(): Map<AgentId, AgentBackend> {
  const backends = new Map<AgentId, AgentBackend>([['claude-code', new MockAgentBackend()]])
  const replay = createReplayBackend()
  if (replay) backends.set('replay', replay)
  return backends
}
