import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../contexts/hosts/hosts.svelte'

export type AssetSigningApi = Pick<HostApi, 'assetCreateUrl' | 'sessionAttachmentUrl'>

/**
 * How this client signs a host file on one host. A person who uses the host
 * (`host.use`) signs any file with `assetCreateUrl`. A caller who does not, a
 * guest of a link, reads only the shared session: it signs a file attached to
 * that session with `sessionAttachmentUrl`, which the host bounds to the
 * session's upload folder. Both give the same URL shape, so `assetUrlCache`
 * keeps one entry per host and path whichever signs it.
 */
export function assetSigner(mayUseHost: boolean, api: AssetSigningApi): Pick<HostApi, 'assetCreateUrl'> {
  if (mayUseHost) return api
  return {
    assetCreateUrl: async (ctx, request) => {
      if (!ctx?.session.sessionId || !request.path) throw new Error('Only a file attached to this session opens here.')
      return api.sessionAttachmentUrl(ctx, {
        path: request.path,
        ...(request.name && { name: request.name }),
        ...(request.download && { download: true }),
      })
    },
  }
}

/** The signer for one host, once the host has said what this client may do
 *  there. Until it answers, the standing is the owner's, and a guest's first
 *  image would be refused and stay failed. */
export async function assetSignerFor(serverId: string, api: AssetSigningApi): Promise<Pick<HostApi, 'assetCreateUrl'>> {
  await serverConnections.serverInfoFor(serverId).catch(() => null)
  return assetSigner(hosts.get(serverId).me.may('host.use'), api)
}
