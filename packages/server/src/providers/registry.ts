import { makeGitHubProvider } from './github/provider'
import type { Provider } from './types'
import type { ProviderId } from '@solus/contracts/types'
import type { RepoRef } from '@solus/contracts/providers'

export function createProviders(): Map<ProviderId, Provider> {
  return new Map<ProviderId, Provider>([['github', makeGitHubProvider()]])
}

const providers = createProviders()

export function getProvider(id: ProviderId): Provider | undefined {
  return providers.get(id)
}

export function providerIdForHost(host: string): ProviderId | null {
  const h = host.toLowerCase()
  if (h === 'github.com' || h.endsWith('.github.com') || h.startsWith('github.')) return 'github'
  return null
}

export function providerForRepo(repo: RepoRef): Provider | null {
  const id = providerIdForHost(repo.host)
  return id ? getProvider(id) ?? null : null
}
