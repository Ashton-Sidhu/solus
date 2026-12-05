import { ClaudeBackend } from './claude/claude-backend'
import { CodexBackend } from './codex/codex-backend'
import { createReplayBackend } from './replay/replay-gate'
import { AcpBackend } from './acp/acp-backend'
import { antigravityAgent } from './acp/antigravity'
import { join } from 'node:path'
import { solusDir } from '../../platform/paths'
import type { AgentBackend } from './agent-backend'
import type { AgentId } from '@solus/contracts/types'

export function createBackends(): Map<AgentId, AgentBackend> {
  const backends = new Map<AgentId, AgentBackend>([
    ['claude-code', new ClaudeBackend()],
    ['codex', new CodexBackend()],
    ['antigravity', new AcpBackend({ agent: antigravityAgent, historyDirectory: join(solusDir(), 'acp-history') })],
  ])
  const replay = createReplayBackend()
  if (replay) backends.set('replay', replay)
  return backends
}
