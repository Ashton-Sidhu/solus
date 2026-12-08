import type { HostReadiness } from '@solus/contracts/types'
import type { OnboardingStep } from './onboarding-model'


export type GetStartedItemId = 'agent' | 'machine' | 'agents' | 'github' | 'project'

export type GetStartedItemState = 'required' | 'open' | 'done'

export interface GetStartedItem {
  id: GetStartedItemId
  label: string
  detail: string
  state: GetStartedItemState
  action: { label: string; step: OnboardingStep } | null
}

export interface GetStartedFacts {
  hasMachine: boolean
  hasSignedInAgent: boolean | null
  githubConnected: boolean | null
  hasProject: boolean | null
}

export interface DraftAgentSetup {
  label: string
  account: string
  model: string
  state: 'required' | 'done'
}

export interface GetStartedList {
  items: GetStartedItem[]
  doneCount: number
  nextItemId: GetStartedItemId | null
}

function agentItem(agent: DraftAgentSetup): GetStartedItem {
  const runsOn = `${agent.model || agent.label} runs on your ${agent.account} account.`
  return agent.state === 'required'
    ? { id: 'agent', label: `Connect ${agent.label}`, detail: `${runsOn} Write now, send after you connect.`, state: 'required', action: null }
    : { id: 'agent', label: `${agent.label} connected`, detail: 'Your draft is ready to send.', state: 'done', action: null }
}

function accountItems(facts: GetStartedFacts, hasAgentItem: boolean): GetStartedItem[] {
  const items: GetStartedItem[] = []
  if (!facts.hasMachine) {
    items.push({ id: 'machine', label: 'Choose a computer', detail: 'The cloud host or your own computer.', state: 'open', action: { label: 'Choose', step: 'machine' } })
  }
  if (facts.githubConnected === false) {
    items.push({ id: 'github', label: 'Connect GitHub', detail: 'Repositories and pull requests. Optional.', state: 'open', action: { label: 'Connect', step: 'code' } })
  }
  if (facts.githubConnected === true && facts.hasProject === false) {
    items.push({ id: 'project', label: 'Add a project', detail: 'A repository your team shares.', state: 'open', action: { label: 'Add', step: 'code' } })
  }
  if (facts.hasSignedInAgent === false && !hasAgentItem) {
    items.push({ id: 'agents', label: 'Connect an agent', detail: 'Sign in to Claude Code or Codex on your computer.', state: 'open', action: { label: 'Connect', step: 'agents' } })
  }
  return items
}

export function getStartedList(agent: DraftAgentSetup | null, facts: GetStartedFacts | null): GetStartedList {
  const items = [
    ...(agent ? [agentItem(agent)] : []),
    ...(facts ? accountItems(facts, agent !== null) : []),
  ]
  return {
    items,
    doneCount: items.filter((item) => item.state === 'done').length,
    nextItemId: items.find((item) => item.state !== 'done')?.id ?? null,
  }
}

export function hasSignedInAgentOn(
  machines: readonly { id: string; readiness: string }[],
  readinessByHost: Readonly<Record<string, HostReadiness>>,
): boolean | null {
  const answers = machines.flatMap((machine) => readinessByHost[machine.id] ?? [])
  if (answers.some((readiness) => Object.values(readiness.agents).some((agent) => agent.signedIn))) return true
  if (answers.length === 0) return null
  return machines.some((machine) => machine.readiness === 'ready' && !readinessByHost[machine.id]) ? null : false
}
