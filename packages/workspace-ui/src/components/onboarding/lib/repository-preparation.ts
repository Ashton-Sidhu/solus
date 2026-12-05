import type { CheckoutStep } from '../../../contexts/workspace/repository-checkout'

export function repositoryName(repositoryKey: string): string {
  return repositoryKey.split('/').filter(Boolean).at(-1) ?? repositoryKey
}

export function chosenRepositoriesSummary(repositoryKeys: readonly string[]): string | null {
  const [first] = repositoryKeys
  if (!first) return null
  if (repositoryKeys.length === 1) return `Clones ${repositoryName(first)}.`
  return `Clones ${repositoryKeys.map(repositoryName).join(', ')}. The new chat opens in ${repositoryName(first)}.`
}

export function repositoryPreparationTitle(
  step: CheckoutStep,
  repositoryKey: string,
  hostLabel: string,
  hostIsStarting: boolean,
): string {
  if (step === 'cloning') return `Cloning ${repositoryName(repositoryKey)} on ${hostLabel}`
  return hostIsStarting ? `Starting ${hostLabel}` : `Connecting to ${hostLabel}`
}
