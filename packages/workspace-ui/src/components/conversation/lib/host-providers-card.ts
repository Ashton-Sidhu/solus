import type { HostProvidersAsk } from '@solus/contracts/add-machine'
import type { SetupAgent } from '@solus/contracts/types'
import { SETUP_PROVIDERS } from '../../servers/lib/host-onboarding'

export function providerLabel(provider: SetupAgent): string {
  return SETUP_PROVIDERS.find((entry) => entry.id === provider)?.label ?? provider
}

export function hostProvidersTitle(ask: HostProvidersAsk): string {
  return `Sign in to ${providerLabel(ask.provider)} on ${ask.hostName}`
}

export function serverOfInstallation<Server extends { id: string; installationId?: string }>(servers: readonly Server[], installationId: string): Server | null {
  return servers.find((server) => server.id === installationId || server.installationId === installationId) ?? null
}
