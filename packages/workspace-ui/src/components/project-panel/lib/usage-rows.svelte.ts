import { untrack } from 'svelte'
import { getAgentContext, hosts, serversStore } from '../../../contexts'
import { messageTimestampClock } from '../../../lib/shared-clock'
import { providerUsage, usageByProvider, type ProviderUsage } from './usage-meters'
import { hiddenUsageProviders, usageProviderItemId } from './panel-items'

export function useUsageRows(options: {
  serverId: string
  active: boolean
  hiddenItems: readonly string[]
  antigravityModelId: string | null
}) {
  const agent = getAgentContext()
  let now = $state(Date.now())
  const host = $derived(hosts.get(options.serverId))
  const usageFact = $derived(host?.usage)
  const usage = $derived(options.active && host?.me.may('host.usage.read') && usageFact?.state === 'ready' ? usageByProvider(usageFact.value) : {})
  const disconnected = $derived(serversStore.readinessFor(options.serverId).readiness !== 'ready')
  const hiddenProviders = $derived(hiddenUsageProviders(options.hiddenItems))
  const rows = $derived(providerUsage(agent.agents, usage, now, options.antigravityModelId, disconnected, hiddenProviders))

  $effect(() => {
    if (!options.active) return
    const watchedHost = host
    return untrack(() => {
      const releaseUsage = watchedHost?.watchUsage()
      const stopClock = messageTimestampClock.subscribe((value) => { now = value })
      return () => {
        stopClock()
        releaseUsage?.()
      }
    })
  })

  const byId = $derived(new Map<string, ProviderUsage>(rows.map((row) => [usageProviderItemId(row.provider), row])))
  return (id: string) => byId.get(id)
}
