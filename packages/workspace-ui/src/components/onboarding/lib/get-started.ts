import type { HostReadiness } from '@solus/contracts/types'
import type { OnboardingStep } from './onboarding-model'


export type GetStartedItemId = 'machine' | 'agents' | 'github' | 'project'

export interface GetStartedItem {
  id: GetStartedItemId
  label: string
  detail: string
  step: OnboardingStep
}

export interface GetStartedFacts {
  hasMachine: boolean
  hasSignedInAgent: boolean | null
  githubConnected: boolean | null
  hasProject: boolean | null
}

export function getStartedItems(facts: GetStartedFacts): GetStartedItem[] {
  const items: GetStartedItem[] = []
  if (!facts.hasMachine) {
    items.push({ id: 'machine', label: 'Choose a computer', detail: 'The cloud host or your own computer', step: 'machine' })
  }
  if (facts.githubConnected === false) {
    items.push({ id: 'github', label: 'Connect GitHub', detail: 'Repositories and pull requests', step: 'code' })
  }
  if (facts.githubConnected === true && facts.hasProject === false) {
    items.push({ id: 'project', label: 'Add a project', detail: 'A repository your team shares', step: 'code' })
  }
  if (facts.hasSignedInAgent === false) {
    items.push({ id: 'agents', label: 'Connect an agent', detail: 'Sign in to Claude Code or Codex on your computer', step: 'agents' })
  }
  return items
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
