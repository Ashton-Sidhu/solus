import { AGENT_LABELS, type AgentId } from '@solus/contracts/types'
import { providerName } from '../../insights/lib/provider'

function nameOf(provider: AgentId): string {
  return providerName(provider) ?? AGENT_LABELS[provider]
}

export function sidebarProviderLabel(provider: AgentId | null | undefined, earlier: readonly AgentId[] = []): string | undefined {
  if (!provider) return undefined
  const active = nameOf(provider)
  return earlier.length ? `${active}. Earlier providers: ${earlier.map(nameOf).join(', ')}` : active
}
