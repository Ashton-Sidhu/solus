import type { HostReadiness } from '@solus/contracts/types'
import type { OnboardingStep } from './onboarding-model'

/**
 * The "Get started" list on the new-tab home for a Solus Cloud account
 * (docs/plans/cloud-onboarding.md §3.7): what cloud onboarding asked and the
 * person skipped. Every item is a live fact read from the stores that own it,
 * never a stored copy, so an item goes away the moment its fact becomes true —
 * wherever it was made true. Each item reopens the onboarding step that sets it.
 */

export type GetStartedItemId = 'machine' | 'agents' | 'github' | 'project'

export interface GetStartedItem {
  id: GetStartedItemId
  label: string
  detail: string
  /** The onboarding step that sets this fact. */
  step: OnboardingStep
}

export interface GetStartedFacts {
  /** A machine the account can run agents on: its cloud host, its own, or a shared one. */
  hasMachine: boolean
  /** Some machine the account can use has a coding agent signed in for this person; null while unknown. */
  hasSignedInAgent: boolean | null
  /** GitHub on the account; null while the workspace service has not answered. */
  githubConnected: boolean | null
  /** The organization has at least one project in Solus Cloud; null while unknown. */
  hasProject: boolean | null
}

/**
 * The open items, in the order onboarding asks them. An unknown fact is not
 * shown as open: an item that appears and then vanishes when the answer comes
 * is worse than one that appears a moment late. An agent signs in on a machine,
 * so it waits for one; a project waits for GitHub because the code step lists
 * GitHub repositories.
 */
export function getStartedItems(facts: GetStartedFacts): GetStartedItem[] {
  const items: GetStartedItem[] = []
  if (!facts.hasMachine) {
    items.push({ id: 'machine', label: 'Choose a computer', detail: 'The cloud host or your own computer', step: 'machine' })
  }
  if (facts.githubConnected === false) {
    items.push({ id: 'github', label: 'Connect GitHub', detail: 'Repositories and pull requests', step: 'code' })
  }
  // The code step lists GitHub repositories; without GitHub it has nothing to offer.
  if (facts.githubConnected === true && facts.hasProject === false) {
    items.push({ id: 'project', label: 'Add a project', detail: 'A repository your team shares', step: 'code' })
  }
  if (facts.hasSignedInAgent === false) {
    items.push({ id: 'agents', label: 'Connect an agent', detail: 'Sign in to Claude Code or Codex on your computer', step: 'agents' })
  }
  return items
}

/**
 * Whether one of the machines has a coding agent signed in for this person. Each
 * machine keeps its own logins (docs/plans/provider-terms-compliance.md §3.5), so
 * the answer comes from each machine's readiness. Null while no machine answered,
 * or while a reachable machine has not answered and none says yes.
 */
export function hasSignedInAgentOn(
  machines: readonly { id: string; readiness: string }[],
  readinessByHost: Readonly<Record<string, HostReadiness>>,
): boolean | null {
  const answers = machines.flatMap((machine) => readinessByHost[machine.id] ?? [])
  if (answers.some((readiness) => Object.values(readiness.agents).some((agent) => agent.signedIn))) return true
  if (answers.length === 0) return null
  return machines.some((machine) => machine.readiness === 'ready' && !readinessByHost[machine.id]) ? null : false
}
