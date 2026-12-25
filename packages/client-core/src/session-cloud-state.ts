import type { SessionCloudHead, SessionHostTurns } from './session-heads'

export type SessionCloudState =
  | { kind: 'push-refused'; continuedOnServerId: string | null; continuedOnHostId: string | null }
  | { kind: 'running-elsewhere'; runningServerId: string }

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
  return null
}

export function sessionCloudStateText(state: SessionCloudState, hostLabel: (serverId: string | null) => string): string {
  switch (state.kind) {
    case 'push-refused': return `This session continued on ${hostLabel(state.continuedOnServerId)}. The turns on this machine are not in it.`
    case 'running-elsewhere': return `Running on ${hostLabel(state.runningServerId)}`
  }
}
