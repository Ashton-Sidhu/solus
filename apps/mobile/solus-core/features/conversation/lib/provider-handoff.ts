import type { Activity } from '@solus/contracts/activity'
import { modelLabelFor, type AgentId } from '@solus/contracts/types'
import { PROVIDERS } from './run-settings'


export type AgentSwitch = Extract<Activity, { kind: 'agent_switched' }>

export function isHandoffPending(threadProvider: AgentId | null, pickedProvider: AgentId): boolean {
  return threadProvider !== null && threadProvider !== pickedProvider
}

export function handoffDividerText(activity: Pick<AgentSwitch, 'provider' | 'model' | 'fromProvider' | 'fromModel'>): string {
  const from = activity.fromProvider ? modelLabelFor(activity.fromProvider, activity.fromModel) : null
  const to = modelLabelFor(activity.provider, activity.model)
  if (from && to) return `${from} → ${to}`
  return `Continued with ${PROVIDERS.find((provider) => provider.id === activity.provider)?.label ?? activity.provider}`
}
