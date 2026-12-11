import { readArtifactPageAttachmentId } from '@solus/contracts/artifact-page'
import { mediaTypeFor } from '@solus/contracts/media-types'
import type { Permission } from '@solus/contracts/permissions'
import type { HostQuery } from '../../lib/host-query'
import type { Listeners } from '../../lib/listeners'
import { settle } from '../../lib/settle'
import { assetNotFoundError, type AssetResource } from '../../lib/client/contracts/assets'
import { isMissingAsset, type CheckoutAsset, type SignedAsset } from './checkout-files'
import { readUploadAttachmentId } from './lib/upload-attachment-id'

export type AttachmentResource = Extract<AssetResource, { readonly _tag: 'attachment' }>

export interface AssetUrlsDeps {
  assets: HostQuery<CheckoutAsset, SignedAsset>
  signAsset: (hostId: string, asset: CheckoutAsset) => Promise<SignedAsset | null>
  connectionChanges: Listeners
  isReady: (hostId: string) => boolean
  may: (hostId: string, permission: Permission) => boolean
  sessionDirectory: (hostId: string, sessionId: string) => string | undefined
}

const ASSET_ID = /^[a-f0-9]{64}\.[a-z0-9][a-z0-9+_-]{0,15}$/

export function attachmentAsset(resource: AttachmentResource): CheckoutAsset {
  const upload = readUploadAttachmentId(resource.attachmentId)
  return upload
    ? { cwd: '~', ...upload }
    : { cwd: '~', assetId: resource.attachmentId, ...(resource.fileName && { name: resource.fileName }) }
}

export class AssetUrls {
  readonly assets: HostQuery<CheckoutAsset, SignedAsset>
  readonly connectionChanges: Listeners

  constructor(private readonly deps: AssetUrlsDeps) {
    this.assets = deps.assets
    this.connectionChanges = deps.connectionChanges
  }

  mediaAsset(hostId: string | null, resource: AssetResource | null): CheckoutAsset | null {
    if (resource?._tag === 'attachment') {
      const upload = readUploadAttachmentId(resource.attachmentId)
      if (upload) return { cwd: '~', ...upload }
      return readArtifactPageAttachmentId(resource.attachmentId) || ASSET_ID.test(resource.attachmentId)
        ? { cwd: '~', assetId: resource.attachmentId }
        : null
    }
    if (resource?._tag !== 'media-file' && resource?._tag !== 'draft-workspace-file') return null
    const cwd = resource._tag === 'draft-workspace-file'
      ? resource.cwd
      : hostId ? this.deps.sessionDirectory(hostId, resource.threadId) : undefined
    return {
      cwd: cwd ?? '~',
      path: resource.path,
      ...(resource._tag === 'media-file' && { sessionId: resource.threadId }),
      ...(resource.disposition === 'attachment' || !mediaTypeFor(resource.path) ? { download: true } : {}),
    }
  }

  mediaKey(hostId: string | null, resource: AssetResource | null, revision?: string | null): string | null {
    const media = this.mediaAsset(hostId, resource)
    return media && hostId ? this.assets.key(hostId, { ...media, ...(revision === undefined ? {} : { revision }) }) : null
  }

  attachmentKey(hostId: string | null, resource: AttachmentResource | null): string | null {
    return hostId && resource ? this.assets.key(hostId, attachmentAsset(resource)) : null
  }

  isAvailable(hostId: string | null, resource: AssetResource | null): boolean {
    return !!hostId && this.deps.isReady(hostId) && this.mediaAsset(hostId, resource) !== null
  }

  mayReadFiles(hostId: string | null): boolean {
    return !!hostId && this.deps.may(hostId, 'host.files.read')
  }

  async refresh(hostId: string, resource: AssetResource, signal?: AbortSignal): Promise<string | null> {
    const asset = resource._tag === 'attachment' ? attachmentAsset(resource) : this.mediaAsset(hostId, resource)
    if (asset === null || signal?.aborted) return null
    const signed = await settle(() => this.deps.signAsset(hostId, asset))
    if (signal?.aborted) return null
    if (signed.ok) return signed.value?.url ?? null
    if (resource._tag !== 'attachment' && isMissingAsset(signed.error)) throw assetNotFoundError(resource)
    throw signed.error
  }
}
