import type { CheckoutStep } from '../../../contexts/workspace/repository-checkout'

/** The name a person knows a repository by: `github.com/acme/web` is `web`. */
export function repositoryName(repositoryKey: string): string {
  return repositoryKey.split('/').filter(Boolean).at(-1) ?? repositoryKey
}

/**
 * What the repository stage says about the chosen repositories, which a
 * search can hide: every one is cloned, and the new chat opens in the first.
 */
export function chosenRepositoriesSummary(repositoryKeys: readonly string[]): string | null {
  const [first] = repositoryKeys
  if (!first) return null
  if (repositoryKeys.length === 1) return `Clones ${repositoryName(first)}.`
  return `Clones ${repositoryKeys.map(repositoryName).join(', ')}. The new chat opens in ${repositoryName(first)}.`
}

/**
 * What the repository stage says while Start prepares the repository. A
 * stopped cloud host is started, which takes minutes, so that wait is named
 * apart from a connection that takes a moment.
 */
export function repositoryPreparationTitle(
  step: CheckoutStep,
  repositoryKey: string,
  hostLabel: string,
  hostIsStarting: boolean,
): string {
  if (step === 'cloning') return `Cloning ${repositoryName(repositoryKey)} on ${hostLabel}`
  return hostIsStarting ? `Starting ${hostLabel}` : `Connecting to ${hostLabel}`
}
