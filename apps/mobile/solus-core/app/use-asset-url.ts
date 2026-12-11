import type { AssetResource } from '../lib/client/contracts/assets'
import { useListened } from './app-context'
import { useHostQuery } from './use-host-query'
import type { AssetUrls, AttachmentResource } from '../features/files/asset-urls'
import { ASSET_URL_FAILED, ASSET_URL_LOADING, assetUrlState, type AssetUrlState } from '../features/files/lib/asset-url-state'

export function useAssetConnectionAvailable(urls: AssetUrls, hostId: string | null, resource: AssetResource | null): boolean {
  return useListened(urls.connectionChanges, () => urls.isAvailable(hostId, resource))
}

export function useAssetUrlState(urls: AssetUrls, hostId: string | null, resource: AssetResource | null, revision?: string | null): AssetUrlState {
  const key = urls.mediaKey(hostId, resource, revision)
  const signed = useHostQuery(urls.assets, key)
  const mayReadFiles = useListened(urls.connectionChanges, () => urls.mayReadFiles(hostId))
  if (hostId === null || resource === null) return ASSET_URL_LOADING
  return key === null ? ASSET_URL_FAILED : assetUrlState(signed, mayReadFiles)
}

export function useRefreshAssetUrl(urls: AssetUrls, hostId: string | null, resource: AssetResource | null): () => Promise<string | null> {
  return async () => hostId === null || resource === null ? null : urls.refresh(hostId, resource).catch(() => null)
}

export function useFreshAssetUrl(urls: AssetUrls, hostId: string | null, resource: AttachmentResource | null) {
  const key = urls.attachmentKey(hostId, resource)
  const signed = useHostQuery(urls.assets, key)
  return {
    url: signed.data?.url ?? null,
    authorizedAt: key !== null && signed.data ? urls.assets.readAt(key) : null,
    error: signed.error,
    refresh: signed.refresh,
  }
}
