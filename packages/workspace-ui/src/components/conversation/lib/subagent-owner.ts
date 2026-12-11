import { getContext, setContext } from 'svelte'

export interface SubagentOwner {
  sessionId: string
  serverId?: string
}

const contextKey = Symbol('subagent-owner')

export function provideSubagentOwner(owner: () => SubagentOwner): void {
  setContext(contextKey, owner)
}

export function getSubagentOwner(): (() => SubagentOwner) | undefined {
  return getContext<(() => SubagentOwner) | undefined>(contextKey)
}
