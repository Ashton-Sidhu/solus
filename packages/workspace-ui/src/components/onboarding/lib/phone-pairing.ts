import { pairLink, type PairEndpoint } from '@solus/client-core/pairing'

export function phonePairLink(endpoints: readonly PairEndpoint[], pairToken: string | null): string | null {
  if (!pairToken) return null
  const endpoint = endpoints.find((entry) => entry.kind === 'lan') ?? endpoints.find((entry) => entry.kind === 'tailnet')
  return endpoint ? pairLink(endpoint, pairToken) : null
}
