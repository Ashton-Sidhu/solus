import type { DiscoveredServer } from '@solus/contracts/types'

export const HOST_DISCOVERY_TIMEOUT_MS = 4_000

export function mergeDiscovered(own: readonly DiscoveredServer[], fromHosts: readonly (readonly DiscoveredServer[])[]): DiscoveredServer[] {
  const merged = new Map<string, DiscoveredServer>()
  const candidates = [...own, ...fromHosts.flatMap((answer) => answer.filter((server) => server.source === 'tailnet'))]
  for (const server of candidates) {
    if (!merged.has(server.installationId)) merged.set(server.installationId, server)
  }
  return [...merged.values()]
}

export function askHostsToDiscover(
  asks: readonly (() => Promise<DiscoveredServer[]>)[],
  timers: { setTimeoutFn?: typeof setTimeout; clearTimeoutFn?: typeof clearTimeout } = {},
): Promise<DiscoveredServer[][]> {
  const { setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout } = timers
  return Promise.all(asks.map((ask) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<DiscoveredServer[]>((resolve) => { timer = setTimeoutFn(() => resolve([]), HOST_DISCOVERY_TIMEOUT_MS) })
    const answer = Promise.resolve().then(ask).catch((): DiscoveredServer[] => [])
    return Promise.race([answer, late]).finally(() => clearTimeoutFn(timer))
  }))
}
