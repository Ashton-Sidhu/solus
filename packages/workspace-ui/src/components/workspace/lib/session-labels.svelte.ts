import { cutText } from '@solus/contracts/text-cut'
import { SvelteMap } from 'svelte/reactivity'
import type { SessionMeta } from '@solus/contracts/types'
import { readSessionMeta } from '@solus/client-core/session-meta'

export interface SessionLabelRef {
  sessionId: string | null
  serverId: string | null
}

export class SessionLabels {
  #labels = new SvelteMap<string, string>()
  #pending = new Set<string>()

  get(sessionId: string | null): string | null {
    return sessionId ? (this.#labels.get(sessionId) ?? null) : null
  }

  ensure(refs: SessionLabelRef[]): void {
    for (const { sessionId, serverId } of refs) {
      if (!sessionId || !serverId || this.#labels.has(sessionId) || this.#pending.has(sessionId)) continue
      this.#pending.add(sessionId)
      void readSessionMeta(serverId, sessionId)
        .then((meta) => {
          const label = sessionMetaLabel(meta)
          if (label) this.#labels.set(sessionId, label)
        })
        .catch(() => {})
        .finally(() => this.#pending.delete(sessionId))
    }
  }
}

export function sessionMetaLabel(meta: SessionMeta | null): string {
  if (!meta) return ''
  const named = meta.customTitle?.trim() || meta.slug?.trim()
  if (named) return named
  const opening = meta.firstMessage?.replace(/\s+/g, ' ').trim() ?? ''
  return opening.length > 48 ? `${cutText(opening, 47)}…` : opening
}
