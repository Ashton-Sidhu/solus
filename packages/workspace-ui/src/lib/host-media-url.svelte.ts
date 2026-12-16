import { serverConnections } from '@solus/client-core/server-connections'
import type { IpcContext } from '@solus/contracts/types'
import { untrack } from 'svelte'
import { assetUrlCache, type SignedAsset } from '../components/artifact/lib/asset-url'
import { assetSignerFor } from './host-asset-signer'
import { githubMediaUrls, type GithubMedia } from './github-media-urls'

export interface HostMediaRequest {
  serverId: string
  path?: string
  assetId?: string
  github?: GithubMedia
  name?: string
  download?: boolean
  ctx?: IpcContext
  refresh?: boolean
}

export async function resolveHostMediaUrl(request: HostMediaRequest): Promise<string> {
  return (await resolveHostMedia(request)).url
}

async function resolveHostMedia(request: HostMediaRequest): Promise<SignedAsset> {
  if (request.github) return { url: await githubMediaUrls.resolve(request.serverId, request.github, request.refresh) }
  const capabilities = await serverConnections.capabilitiesFor(request.serverId)
  if (capabilities.assetUrls !== true) throw new Error('Update the host to show media from it.')
  return assetUrlCache.resolveAsset({
    serverId: request.serverId,
    path: request.assetId ? undefined : request.path,
    assetId: request.assetId,
    name: request.name,
    download: request.download,
    origin: serverConnections.httpOriginFor(request.serverId),
    api: await assetSignerFor(request.serverId, serverConnections.apiFor(request.serverId)),
    ctx: request.ctx,
    refresh: request.refresh,
  })
}

export class HostMediaUrl {
  url = $state<string | null>(null)
  imageDimensions = $state.raw<SignedAsset['imageDimensions'] | null>(null)
  hasFailed = $state(false)
  private generation = 0
  private readonly request: () => HostMediaRequest | null

  constructor(request: () => HostMediaRequest | null) {
    this.request = request
    const current = $derived(request())
    const sourceKey = $derived.by(() => {
      if (!current) return null
      const { serverId, assetId, github, name, path, download, ctx } = current
      if (github) return JSON.stringify([serverId, 'github', github.url, github.repository])
      if (assetId) return JSON.stringify([serverId, 'asset', assetId, name])
      if (!path) return null
      const session = ctx?.session
      return JSON.stringify([
        serverId, 'path', download === true, path, name, session?.gitContext?.worktreePath,
        session?.workingDirectory, session?.sessionId || session?.draftId,
      ])
    })
    $effect(() => {
      void this.load(sourceKey === null ? null : untrack(() => current), false)
    })
  }

  async retry(): Promise<void> {
    await this.load(this.request(), true)
    if (this.hasFailed) throw new Error('The host cannot serve this file.')
  }

  async reload(): Promise<void> {
    await this.load(this.request(), false)
  }

  private async load(request: HostMediaRequest | null, refresh: boolean): Promise<void> {
    const generation = ++this.generation
    this.url = null
    this.imageDimensions = null
    this.hasFailed = false
    if (!request || (!request.path && !request.assetId && !request.github)) {
      return
    }
    try {
      const media = await resolveHostMedia({ ...request, refresh })
      if (generation !== this.generation) return
      this.imageDimensions = media.imageDimensions ?? null
      this.url = media.url
      this.hasFailed = false
    } catch {
      if (generation !== this.generation) return
      this.hasFailed = true
    }
  }
}
