import { afterPaint } from '../../../lib/after-paint'

type ConversationModule = typeof import('../ConversationView.svelte')

let loaded: ConversationModule | null = null
let pending: Promise<ConversationModule> | null = null

export function loadConversationView(): ConversationModule | Promise<ConversationModule> {
  if (loaded) return loaded
  if (!pending) {
    pending = import('../ConversationView.svelte').then((module) => {
      loaded = module
      return module
    }).catch((error) => {
      pending = null
      throw error
    })
  }
  return pending
}

export function preloadConversationView(): void {
  void afterPaint()
    .then(() => new Promise<void>((resolve) => {
      if ('requestIdleCallback' in globalThis) requestIdleCallback(() => resolve(), { timeout: 2_000 })
      else resolve()
    }))
    .then(() => loadConversationView())
    .catch(() => {})
}
