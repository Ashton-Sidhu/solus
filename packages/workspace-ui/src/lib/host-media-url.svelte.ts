import { serverConnections } from '@solus/client-core/server-connections'
import type { IpcContext } from '@solus/contracts/types'
import { untrack } from 'svelte'
import { assetUrlCache } from '../components/artifact/lib/asset-url'
import { assetSignerFor } from './host-asset-signer'

/** A file on a host that a client wants to show: a path or a stored asset. */
export interface HostMediaRequest {
  serverId: string
  /** Absolute path on the host. Exclusive with `assetId`. */
  path?: string
  /** Content-addressed asset id, the part after `asset://`. */
  assetId?: string
  /** Filename for an asset or a video. */
  name?: string
  /** Sign a checkout or session-upload download URL for non-media files. */
  download?: boolean
  ctx?: IpcContext
  /** Mint a new signed URL even when the cached one has time left. */
  refresh?: boolean
}

/**
 * A URL this client can load for a host file or asset. Every client, the
 * desktop app with its own host included, asks the host to sign a short-lived
 * URL, which `assetUrlCache` shares and renews. One path means a file shows the
 * same on desktop, web, and mobile.
 */
export async function resolveHostMediaUrl(request: HostMediaRequest): Promise<string> {
  const capabilities = await serverConnections.capabilitiesFor(request.serverId)
  if (capabilities.assetUrls !== true) throw new Error('Update the host to show media from it.')
  return assetUrlCache.resolve({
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

/**
 * The URL for one host file, kept current while a component shows it. Create it
 * during component setup. `url` is null while it resolves and when it fails;
 * `retry` mints a fresh URL, which is what a player needs after the host
 * refuses an expired one.
 */
export class HostMediaUrl {
  url = $state<string | null>(null)
  hasFailed = $state(false)
  private generation = 0
  private readonly request: () => HostMediaRequest | null

  constructor(request: () => HostMediaRequest | null) {
    this.request = request
    const current = $derived(request())
    // The request also carries live session state for RPC. A new turn changes
    // that state even when every mounted player still points at the same file.
    const sourceKey = $derived.by(() => {
      if (!current) return null
      const { serverId, assetId, name, path, download, ctx } = current
      if (assetId) return JSON.stringify([serverId, 'asset', assetId, name])
      if (!path) return null
      // Paths can be project-relative or refer to a session's upload.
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

  /** Resolve again with a new signed URL. Rejects when the host still cannot
   *  serve the file, so a player can stay in its error state. */
  async retry(): Promise<void> {
    await this.load(this.request(), true)
    if (this.hasFailed) throw new Error('The host cannot serve this file.')
  }

  private async load(request: HostMediaRequest | null, refresh: boolean): Promise<void> {
    const generation = ++this.generation
    this.url = null
    this.hasFailed = false
    if (!request || (!request.path && !request.assetId)) {
      return
    }
    try {
      const url = await resolveHostMediaUrl({ ...request, refresh })
      if (generation !== this.generation) return
      this.url = url
      this.hasFailed = false
    } catch {
      if (generation !== this.generation) return
      this.hasFailed = true
    }
  }
}
