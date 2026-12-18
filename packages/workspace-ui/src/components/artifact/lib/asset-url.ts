import { hostKey } from '@solus/client-core/host-key'
import type { HostApi } from '@solus/client-core/host-api'
import type { AssetCreateUrlResult } from '@solus/contracts/rpc'
import type { IpcContext } from '@solus/contracts/types'

export const ASSET_URL_REFRESH_WINDOW_MS = 60_000

export interface SignedAsset {
  url: string
  imageDimensions?: { width: number; height: number }
}

interface CachedAssetUrl extends SignedAsset {
  expiresAt: number
}

export interface SignedAssetUrlRequest {
  serverId: string
  path?: string
  assetId?: string
  name?: string
  download?: boolean
  origin: string
  api: Pick<HostApi, 'assetCreateUrl'>
  ctx?: IpcContext
  refresh?: boolean
}

export interface SignedAssetFindRequest {
  serverId: string
  paths: string[]
  origin: string
  api: Pick<HostApi, 'assetFindUrl'>
  ctx?: IpcContext
}

export class AssetUrlCache {
  private readonly entries = new Map<string, CachedAssetUrl>()
  private readonly pendingMints = new Map<string, Promise<AssetCreateUrlResult>>()

  async resolve(request: SignedAssetUrlRequest, now = Date.now()): Promise<string> {
    return (await this.resolveAsset(request, now)).url
  }

  async resolveAsset(request: SignedAssetUrlRequest, now = Date.now()): Promise<SignedAsset> {
    const sourceKey = request.assetId
      ? `asset:${request.assetId}:${request.name ?? ''}`
      : request.name
        ? `named-path:${JSON.stringify([request.path, request.name, request.download === true])}`
        : `path:${request.download ? 'download:' : ''}${request.path ?? ''}`
    const key = hostKey(request.serverId, sourceKey)
    const cached = this.entries.get(key)
    if (!request.refresh && cached && cached.expiresAt - now > ASSET_URL_REFRESH_WINDOW_MS) return cached

    let pending = this.pendingMints.get(key)
    if (!pending) {
      pending = request.api.assetCreateUrl(
        request.ctx,
        request.assetId
          ? { assetId: request.assetId, name: request.name }
          : { path: request.path, ...(request.name && { name: request.name }), ...(request.download && { download: true }) },
      )
      const mint = pending
      this.pendingMints.set(key, mint)
      void mint.then(
        () => this.forgetPendingMint(key, mint),
        () => this.forgetPendingMint(key, mint),
      )
    }
    return this.remember(key, request.origin, await pending)
  }

  private forgetPendingMint(key: string, mint: Promise<AssetCreateUrlResult>): void {
    if (this.pendingMints.get(key) === mint) this.pendingMints.delete(key)
  }

  async find(request: SignedAssetFindRequest): Promise<{ path: string; url: string } | null> {
    const found = await request.api.assetFindUrl(request.ctx, { paths: request.paths })
    if (!found) return null
    const key = hostKey(request.serverId, `path:${found.path}`)
    return { path: found.path, url: this.remember(key, request.origin, found).url }
  }

  private remember(key: string, origin: string, minted: AssetCreateUrlResult): CachedAssetUrl {
    const entry = {
      url: new URL(minted.relativeUrl, `${origin.replace(/\/+$/, '')}/`).toString(),
      expiresAt: minted.expiresAt,
      ...(minted.imageDimensions && { imageDimensions: minted.imageDimensions }),
    }
    this.entries.set(key, entry)
    return entry
  }

  clear(): void {
    this.entries.clear()
    this.pendingMints.clear()
  }
}

export const assetUrlCache = new AssetUrlCache()
