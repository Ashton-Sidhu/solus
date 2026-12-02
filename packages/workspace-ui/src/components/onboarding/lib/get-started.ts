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
  /** Some machine the account can use reports a coding agent signed in; null while unknown. */
  hasSignedInAgent: boolean | null
  /** GitHub on the account; null while the workspace service has not answered. */
  githubConnected: boolean | null
  /** The organization has at least one project in Solus Cloud; null while unknown. */
  hasProject: boolean | null
}

/**
 * The open items, in the order onboarding asks them. An unknown fact is not
 * shown as open: an item that appears and then vanishes when the answer comes
 * is worse than one that appears a moment late. Account agent seats can be
 * connected before a machine is chosen; a project waits for GitHub because the
 * code step lists GitHub repositories.
 */
export function getStartedItems(facts: GetStartedFacts): GetStartedItem[] {
  const items: GetStartedItem[] = []
  if (!facts.hasMachine) {
    items.push({ id: 'machine', label: 'Choose a computer', detail: 'The cloud host or your own computer', step: 'machine' })
  }
  if (facts.hasSignedInAgent === false) {
    items.push({ id: 'agents', label: 'Connect an agent', detail: 'Connect Claude Code or Codex to your account', step: 'agents' })
  }
  if (facts.githubConnected === false) {
    items.push({ id: 'github', label: 'Connect GitHub', detail: 'Repositories and pull requests', step: 'code' })
  }
  // The code step lists GitHub repositories; without GitHub it has nothing to offer.
  if (facts.githubConnected === true && facts.hasProject === false) {
    items.push({ id: 'project', label: 'Add a project', detail: 'A repository your team shares', step: 'code' })
  }
  return items
}
