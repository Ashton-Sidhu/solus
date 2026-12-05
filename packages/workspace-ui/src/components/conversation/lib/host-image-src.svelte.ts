import { SvelteMap } from 'svelte/reactivity'
import { hostKey } from '@solus/client-core/host-key'
import type { IpcContext } from '@solus/contracts/types'
import { assetUrlCache } from '../../artifact/lib/asset-url'
import { assetSignerFor, type AssetSigningApi } from '../../../lib/host-asset-signer'

export interface HostImageRequest {
  hostPath: string
  serverId: string
  origin: string
  api: AssetSigningApi
  ctx?: IpcContext
}

export type HostImageState =
  | { status: 'pending' }
  | { status: 'ready'; url: string }
  | { status: 'failed' }

class HostImageSources {
  private readonly states = new SvelteMap<string, HostImageState>()

  stateFor(serverId: string, hostPath: string): HostImageState {
    return this.states.get(hostKey(serverId, hostPath)) ?? { status: 'pending' }
  }

  request(request: HostImageRequest): void {
    const key = hostKey(request.serverId, request.hostPath)
    if (this.states.has(key)) return
    this.states.set(key, { status: 'pending' })
    void assetSignerFor(request.serverId, request.api)
      .then((api) => assetUrlCache.resolve({
        serverId: request.serverId,
        path: request.hostPath,
        origin: request.origin,
        api,
        ctx: request.ctx,
      }))
      .then((url) => this.states.set(key, { status: 'ready', url }))
      .catch(() => this.states.set(key, { status: 'failed' }))
  }
}

export const hostImageSources = new HostImageSources()
