import { hostKey } from '@solus/client-core/host-key'
import { serverConnections } from '@solus/client-core/server-connections'
import type { AssetCreateUrlResult } from '@solus/contracts/rpc'

const REFRESH_WINDOW_MS = 60_000

export interface GithubMedia {
  url: string
  repository?: string
}

class GithubMediaUrls {
  readonly #signed = new Map<string, AssetCreateUrlResult>()
  readonly #pending = new Map<string, Promise<AssetCreateUrlResult>>()
  readonly #refused = new Set<string>()

  async resolve(serverId: string, media: GithubMedia, refresh = false): Promise<string> {
    const key = this.#keyOf(serverId, media)
    if (refresh) {
      this.#refused.delete(key)
      this.#signed.delete(key)
    }
    if (this.#refused.has(key)) return media.url
    const signed = this.#signed.get(key)
    try {
      if (signed && signed.expiresAt - Date.now() > REFRESH_WINDOW_MS) return this.#urlOn(serverId, signed)
      const minted = await this.#mint(key, serverId, media)
      this.#signed.set(key, minted)
      return this.#urlOn(serverId, minted)
    } catch {
      return media.url
    }
  }

  refuse(serverId: string, media: GithubMedia): void {
    this.#refused.add(this.#keyOf(serverId, media))
  }

  #keyOf(serverId: string, { url, repository }: GithubMedia): string {
    return hostKey(serverId, `${repository ?? ''}\0${url}`)
  }

  #urlOn(serverId: string, { relativeUrl }: AssetCreateUrlResult): string {
    return new URL(relativeUrl, `${serverConnections.httpOriginFor(serverId).replace(/\/+$/, '')}/`).toString()
  }

  async #mint(key: string, serverId: string, { url, repository }: GithubMedia): Promise<AssetCreateUrlResult> {
    let pending = this.#pending.get(key)
    if (!pending) {
      pending = this.#requestUrl(serverId, url, repository).finally(() => this.#pending.delete(key))
      this.#pending.set(key, pending)
    }
    return pending
  }

  async #requestUrl(serverId: string, url: string, repository: string | undefined): Promise<AssetCreateUrlResult> {
    const capabilities = await serverConnections.capabilitiesFor(serverId)
    if (capabilities.githubMediaUrls !== true) throw new Error('The host does not sign GitHub media.')
    return serverConnections.apiFor(serverId).prMediaUrl(undefined, url, repository)
  }
}

export const githubMediaUrls = new GithubMediaUrls()
