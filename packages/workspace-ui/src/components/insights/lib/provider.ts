import { modelLabelFor, type AgentId } from '@solus/contracts/types'

export type ProviderMarkId = 'claude' | 'codex' | 'antigravity' | null

export function providerMark(provider: string | null | undefined): ProviderMarkId {
  if (provider === 'claude' || provider === 'claude-code') return 'claude'
  if (provider === 'codex') return 'codex'
  if (provider === 'antigravity') return 'antigravity'
  return null
}

export function modelName(
  provider: string | null | undefined,
  model: string | null | undefined,
): string | null {
  if (!model) return null
  const mark = providerMark(provider)
  const agents: AgentId[] =
    mark === 'claude' ? ['claude-code'] : mark === 'codex' ? ['codex'] : mark === 'antigravity' ? ['antigravity'] : ['claude-code', 'codex']
  for (const agent of agents) {
    const label = modelLabelFor(agent, model)
    if (label && label !== model) return label
  }
  return model
}

export function providerName(provider: string | null | undefined): string | null {
  const mark = providerMark(provider)
  if (mark === 'claude') return 'Claude Code'
  if (mark === 'codex') return 'Codex'
  if (mark === 'antigravity') return 'Google Antigravity'
  if (provider === 'replay') return 'Replay (dev)'
  return null
}
