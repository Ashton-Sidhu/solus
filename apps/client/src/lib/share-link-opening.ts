import type { ShareLinkResolution } from '@solus/client-core/guest-link'
import type { GuestLink } from '@solus/contracts/sharing'
import { solusApiId } from '@solus/contracts/uplink'
import { routeForUrl, type HostRoute } from '@solus/contracts/host-routes'
import { appLinkUrl } from '@solus/workspace-ui/contexts/sharing/app-link'

export type ShareLinkOpening =
  | { kind: 'member'; address: string; runnerHostId: string | null }
  | { kind: 'guest'; host: HostRoute[]; mirror: string | null }
  | { kind: 'failed'; reason: string }

export type GuestOpening = Exclude<ShareLinkOpening, { kind: 'member' }>

export function shareLinkOpening(resolution: ShareLinkResolution, link: GuestLink, origin: string): ShareLinkOpening {
  if (resolution.kind === 'no-door') return { kind: 'guest', host: [routeForUrl(origin)], mirror: null }
  if (resolution.kind === 'unknown-link') return { kind: 'failed', reason: 'This link does not open anything. Ask for the current link.' }
  const { target } = resolution
  if (target.opensAs.kind === 'member') {
    return { kind: 'member', address: appLinkUrl(origin, link.resource, solusApiId(target.organizationId)), runnerHostId: target.host?.hostId ?? null }
  }
  return { kind: 'guest', host: target.host?.routes ?? [], mirror: origin }
}
