import type { SessionCloudHead, SessionHostTurn, SessionHostTurns } from './session-heads'

export type SessionCloudState =
  | { kind: 'push-refused'; continuedOnServerId: string | null; continuedOnHostId: string | null }
  | { kind: 'running-elsewhere'; runningServerId: string }
  | { kind: 'not-synced' }

export interface SessionCloudStateInput {
  runServerId: string
  turns: SessionHostTurns
  cloud: SessionCloudHead | null | undefined
  runningServerId: string | null
  wasPromptRefused?: boolean
}

export function sessionCloudState(input: SessionCloudStateInput): SessionCloudState | null {
  const { runServerId, turns, cloud, runningServerId } = input
  if (turns.of(runServerId)?.pushRefused || input.wasPromptRefused) {
    return { kind: 'push-refused', continuedOnServerId: cloud?.lastRunServerId ?? null, continuedOnHostId: cloud?.lastRunHostId ?? null }
  }
  if (runningServerId && runningServerId !== runServerId) return { kind: 'running-elsewhere', runningServerId }
  if (!cloud || cloud.syncedTurn <= 0) return null
  return turns.newestTurn > cloud.syncedTurn ? { kind: 'not-synced' } : null
}

export function sessionCloudStateText(state: SessionCloudState, hostLabel: (serverId: string | null) => string): string {
  switch (state.kind) {
    case 'push-refused': return `This session continued on ${hostLabel(state.continuedOnServerId)}. The turns on this machine are not in it.`
    case 'running-elsewhere': return `Running on ${hostLabel(state.runningServerId)}`
    case 'not-synced': return 'Not synced yet'
  }
}

export function conversationAwaitsMachine(input: {
  hasStarted: boolean
  messageCount: number
  isLoadingHistory: boolean
  hasStatusCard: boolean
  runServerId: string
  isRunHostAway: boolean
  runTurn: SessionHostTurn | undefined
  cloud: SessionCloudHead | null | undefined
}): boolean {
  if (!input.hasStarted || input.messageCount > 0 || input.isLoadingHistory || input.hasStatusCard) return false
  if (!input.cloud || input.cloud.syncedTurn <= 0) return false
  if (input.cloud.lastRunServerId === input.runServerId && !input.isRunHostAway) return false
  return !input.runTurn || input.runTurn.syncedTurn <= 0
}
