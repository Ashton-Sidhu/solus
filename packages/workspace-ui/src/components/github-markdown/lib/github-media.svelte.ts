import { getContext, setContext } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { hostKey } from '@solus/client-core/host-key'
import { serverConnections } from '@solus/client-core/server-connections'
import { githubMediaFetchUrl } from '@solus/contracts/github-media'
import type { AssetCreateUrlResult } from '@solus/contracts/rpc'


export const GITHUB_MEDIA_REFRESH_WINDOW_MS = 60_000

export interface GithubMediaSigner {
  signs: (serverId: string) => Promise<boolean>
  mint: (serverId: string, githubMediaUrl: string, repository?: string) => Promise<AssetCreateUrlResult>
  origin: (serverId: string) => string
}

type GithubMediaEntry =
  | { status: 'pending' }
  | { status: 'ready'; url: string; expiresAt: number }
  | { status: 'refused' }

function entryKey(serverId: string, source: string, repository: string | undefined): string {
  return hostKey(serverId, `${repository ?? ''}\0${source}`)
}

export class GithubMediaSources {
  readonly #entries = new SvelteMap<string, GithubMediaEntry>()
  readonly #signer: GithubMediaSigner
  readonly #now: () => number

  constructor(signer: GithubMediaSigner, now: () => number = Date.now) {
    this.#signer = signer
    this.#now = now
  }

  sourceFor(serverId: string, source: string, repository?: string): string | null {
    const entry = this.#entries.get(entryKey(serverId, source, repository))
    if (!entry) return null
    if (entry.status === 'refused') return source
    if (entry.status === 'ready' && entry.expiresAt > this.#now()) return entry.url
    return null
  }

  request(serverId: string, source: string, repository?: string): void {
    const key = entryKey(serverId, source, repository)
    const entry = this.#entries.get(key)
    if (entry?.status === 'pending' || entry?.status === 'refused') return
    if (entry?.status === 'ready' && entry.expiresAt - this.#now() > GITHUB_MEDIA_REFRESH_WINDOW_MS) return
    if (!githubMediaFetchUrl(source)) {
      this.#entries.set(key, { status: 'refused' })
      return
    }
    if (entry?.status !== 'ready') this.#entries.set(key, { status: 'pending' })
    void this.#mint(key, serverId, source, repository)
  }

  refuse(serverId: string, source: string, repository?: string): void {
    this.#entries.set(entryKey(serverId, source, repository), { status: 'refused' })
  }

  async #mint(key: string, serverId: string, source: string, repository: string | undefined): Promise<void> {
    try {
      if (!(await this.#signer.signs(serverId))) throw new Error('The host does not sign GitHub media.')
      const minted = await this.#signer.mint(serverId, source, repository)
      const origin = this.#signer.origin(serverId)
      if (!origin) throw new Error('The host has no origin.')
      const url = new URL(minted.relativeUrl, `${origin.replace(/\/+$/, '')}/`).toString()
      this.#entries.set(key, { status: 'ready', url, expiresAt: minted.expiresAt })
    } catch {
      this.#entries.set(key, { status: 'refused' })
    }
  }
}

export const githubMediaSources = new GithubMediaSources({
  signs: async (serverId) => (await serverConnections.capabilitiesFor(serverId)).githubMediaUrls === true,
  mint: (serverId, githubMediaUrl, repository) => serverConnections.apiFor(serverId).prMediaUrl(undefined, githubMediaUrl, repository),
  origin: (serverId) => serverConnections.httpOriginFor(serverId),
})

const KEY = Symbol('github-media-location')

export interface GithubMediaLocation {
  serverId: string | null
  repository: string | undefined
}

export function setGithubMediaLocation(location: () => GithubMediaLocation): void {
  setContext(KEY, location)
}

export function getGithubMediaLocation(): (() => GithubMediaLocation) | null {
  return getContext<(() => GithubMediaLocation) | undefined>(KEY) ?? null
}
