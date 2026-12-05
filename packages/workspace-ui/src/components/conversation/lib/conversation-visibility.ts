import { getContext, setContext } from 'svelte'

const contextKey = Symbol('conversation-visibility')

export function provideConversationVisibility(isVisible: () => boolean): void {
  setContext(contextKey, isVisible)
}

export function conversationIsVisible(): () => boolean {
  return getContext<(() => boolean) | undefined>(contextKey) ?? (() => true)
}
