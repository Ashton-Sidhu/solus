import type { AccountState } from '@solus/contracts/account-types'
import type { RepoRef } from '@solus/contracts/providers'
import { repositoryKeyOf } from '@solus/contracts/repository-key'
import { SvelteMap } from 'svelte/reactivity'
import type { PrActivityTarget } from './activity-data'

const storagePrefix = 'solus:pr-comment-draft:'

export function prCommentDraftKey(
  serverId: string,
  organizationId: string | null,
  account: AccountState,
  target: PrActivityTarget,
  fallbackRepo: RepoRef | null,
): string | null {
  const owner = target.remoteOwner ?? target.owner
  const repo = target.host && owner && target.repo
    ? { host: target.host, owner, repo: target.repo }
    : fallbackRepo
  if (!repo) return null
  const viewer = account.kind === 'signed-in' ? [account.consoleUrl, account.identity.sub] : [account.kind]
  return storagePrefix + JSON.stringify([serverId, organizationId, viewer, repositoryKeyOf(repo), target.number])
}

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export class PrCommentDrafts {
  readonly #saved = new SvelteMap<string, string>()
  readonly #pending = new SvelteMap<string, { body: string }>()
  readonly #unsaved = new Map<string, string>()

  constructor(private readonly storage: () => DraftStorage = () => localStorage) {}

  get(key: string): string {
    return this.#pending.get(key)?.body ?? this.#saved.get(key) ?? this.#read(key)
  }

  async edit(key: string, body: string): Promise<void> {
    if (body === this.get(key)) return
    const pending = { body }
    this.#pending.set(key, pending)
    await this.#writeWithLock(key, () => this.#write(key, body))
    if (this.#pending.get(key) === pending) {
      this.#pending.delete(key)
      this.refresh(key)
    }
  }

  async clearSubmitted(key: string, body: string): Promise<boolean> {
    return this.#writeWithLock(key, () => {
      const matches = this.#read(key) === body
      if (matches) this.#write(key, '')
      else this.refresh(key)
      return matches
    })
  }

  refresh(key: string): void {
    const body = this.#read(key)
    if (body) this.#saved.set(key, body)
    else this.#saved.delete(key)
  }

  #read(key: string): string {
    const unsaved = this.#unsaved.get(key)
    if (unsaved !== undefined) return unsaved
    try {
      return this.storage().getItem(key) ?? ''
    } catch {
      return ''
    }
  }

  #write(key: string, body: string): void {
    try {
      const storage = this.storage()
      if (body) storage.setItem(key, body)
      else storage.removeItem(key)
      this.#unsaved.delete(key)
    } catch {
      this.#unsaved.set(key, body)
    }
    this.refresh(key)
  }

  async #writeWithLock<T>(key: string, write: () => T): Promise<T> {
    try {
      const locks = globalThis.navigator?.locks
      if (locks) return await locks.request(key, write)
    } catch {}
    return write()
  }
}

export const prCommentDrafts = new PrCommentDrafts()

globalThis.addEventListener?.('storage', (event) => {
  if (event.storageArea === localStorage && event.key?.startsWith(storagePrefix)) {
    prCommentDrafts.refresh(event.key)
  }
})
