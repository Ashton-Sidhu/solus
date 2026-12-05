import { hostPathBaseName } from '@solus/contracts/host-path'
import { localProjectKey } from '@solus/contracts/repository-key'


export interface CheckoutFacts {
  serverId: string
  path: string
  repositoryKey?: string | null
}

export function projectKeyOf(checkout: CheckoutFacts): string {
  return checkout.repositoryKey || localProjectKey(checkout.serverId, checkout.path)
}

export interface ProjectGroup<Checkout> {
  key: string
  checkouts: Checkout[]
}

export function groupByProject<Checkout>(
  checkouts: Iterable<Checkout>,
  factsOf: (checkout: Checkout) => CheckoutFacts,
): ProjectGroup<Checkout>[] {
  const groups = new Map<string, ProjectGroup<Checkout>>()
  for (const checkout of checkouts) {
    const key = projectKeyOf(factsOf(checkout))
    const group = groups.get(key)
    if (group) group.checkouts.push(checkout)
    else groups.set(key, { key, checkouts: [checkout] })
  }
  return [...groups.values()]
}

export function localProjectParts(projectKey: string): CheckoutFacts | null {
  const at = projectKey.search(/:(?:[/~]|[A-Za-z]:(?:[\\/]|$)|\\\\)/)
  if (at <= 0) return null
  return { serverId: projectKey.slice(0, at), path: projectKey.slice(at + 1) }
}

export function projectKeyLabel(projectKey: string): string {
  const path = localProjectParts(projectKey)?.path ?? projectKey
  return hostPathBaseName(path) || path
}
