import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../contexts/hosts/hosts.svelte'

export type AssetSigningApi = Pick<HostApi, 'assetCreateUrl' | 'sessionAttachmentUrl'>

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

export async function assetSignerFor(serverId: string, api: AssetSigningApi): Promise<Pick<HostApi, 'assetCreateUrl'>> {
  await serverConnections.serverInfoFor(serverId).catch(() => null)
  return assetSigner(hosts.get(serverId).me.may('host.use'), api)
}
