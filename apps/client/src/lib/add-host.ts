import { normalizeServerUrl, pairServer, urlHost } from '@solus/client-core/pairing'
import { defaultDeviceLabel } from '@solus/client-core/device-label'
import type { KnownHost } from '@solus/client-core/known-host'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { mergeRoutes, routeForUrl } from '@solus/contracts/host-routes'
import { track } from '@solus/workspace-ui/lib/analytics'
import { classifyConnectInput, probeServer, type ProbedServer } from './connect'

export interface ServingOrigin {
  entry: KnownHost | null
  known: KnownHost | null
}

export async function probeServingOrigin(origin: string): Promise<ServingOrigin | null> {
  const health = await probeServer(origin)
  if (!health.ok) return null
  const normalizedOrigin = normalizeServerUrl(origin)
  const known = (health.installationId ? hostCatalog.pairedHost(health.installationId) : null)
    ?? hostCatalog.hosts().find((server) => server.routes.some((route) => normalizeServerUrl(route.url) === normalizedOrigin))
  const entry: KnownHost | null = health.requireAuth === false && health.installationId
    ? { id: health.installationId, routes: mergeRoutes([], [routeForUrl(origin)], 'page', Date.now()), sessionToken: '', installationId: health.installationId, label: health.name || 'This computer', os: health.os, lastConnected: Date.now() }
    : null
  return { entry, known: known ?? null }
}

export function unreachableMessage(url: string, health: ProbedServer, pageProtocol: string): string {
  if (!health.unreachable) {
    return `A server answered at ${urlHost(url)}, but it is not a Solus host. Check the port shown in Settings → Hosts → Access on the host.`
  }
  if (health.unreachable === 'insecure-blocked' || (pageProtocol === 'https:' && url.startsWith('http://'))) {
    return `This page is served over https, so it cannot reach ${urlHost(url)} over plain http. Open Solus from the host's own address instead.`
  }
  if (health.unreachable === 'timeout') {
    return `${urlHost(url)} did not answer in time. Check that Tailscale or your Wi-Fi is on, on this device and on the host.`
  }
  if (health.unreachable === 'refused') {
    return `Nothing listens at ${urlHost(url)}. Check the port; a Solus host often uses 3000.`
  }
  return `No Solus server answered at ${urlHost(url)}. Check the address and port shown in Settings → Hosts → Access on the host.`
}

export interface AddHostRequest {
  input: string
  code?: string
  serverLabel?: string
  deviceLabel?: string
}

export async function addHostFromInput({
  input,
  code = '',
  serverLabel = '',
  deviceLabel = defaultDeviceLabel(),
}: AddHostRequest): Promise<KnownHost> {
  const classified = classifyConnectInput(input)
  if (classified.kind === 'empty') {
    throw new Error('Paste a pairing link or enter a server address')
  }
  const trimmedCode = code.trim()

  const label = serverLabel.trim()
  const method = 'token'
  try {
    let server: KnownHost
    if (classified.kind === 'link') {
      ({ server } = await pairServer({
        url: classified.url,
        pairToken: classified.pairToken,
        deviceLabel: deviceLabel.trim() || defaultDeviceLabel(),
        serverLabel: label,
      }))
    } else {
      const health = await probeServer(classified.url)
      if (!health.ok) throw new Error(unreachableMessage(classified.url, health, location.protocol))
      const trusted = health.requireAuth === false
      if (!trusted && !/^\d{6}$/.test(trimmedCode)) {
        throw new Error('Enter the 6-digit code from the server')
      }
      const result = await pairServer({
        url: classified.url,
        pairToken: trusted && !trimmedCode ? undefined : trimmedCode,
        deviceLabel: deviceLabel.trim() || defaultDeviceLabel(),
        serverLabel: label,
        reportedName: health.name,
      })
      server = result.server
    }
    track('pairing_completed', { method })
    return server
  } catch (err) {
    track('pairing_failed', { method })
    throw err
  }
}
