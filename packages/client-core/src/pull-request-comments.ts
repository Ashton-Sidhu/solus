import type { PrConversationItem } from '@solus/contracts/providers'

export function isOwnConversationComment(item: PrConversationItem, viewerLogin: string | null): boolean {
  return item.kind === 'comment' && !!viewerLogin && item.author.toLowerCase() === viewerLogin.toLowerCase()
}
