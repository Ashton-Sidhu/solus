import type { AgentScope, TreeSessionRow } from '@solus/client-core/session-tree'

export interface AgentFilterOption {
  scope: AgentScope
  label: string
  state: 'running' | 'done' | null
  isRemote: boolean
}

export function agentFilterOptions(sessionId: string, started: readonly TreeSessionRow[]): AgentFilterOption[] {
  if (started.length === 0) return []
  return [
    { scope: 'all', label: 'All', state: null, isRemote: false },
    { scope: sessionId, label: 'This session', state: null, isRemote: false },
    ...started.map((row): AgentFilterOption => ({
      scope: row.sessionId,
      label: row.title,
      state: row.isRunning ? 'running' : 'done',
      isRemote: row.isRemote,
    })),
  ]
}

export function steppedOption(options: readonly AgentFilterOption[], current: AgentScope, step: -1 | 1): AgentFilterOption | null {
  if (options.length === 0) return null
  const index = Math.max(0, options.findIndex((option) => option.scope === current))
  return options[(index + step + options.length) % options.length]!
}
