import { historySearchTargetSchema } from '@solus/contracts/session-history'
import type { SessionSearchTarget } from '@solus/contracts/session-search'

const SEARCH_TARGET_PREFIX = 'solus-search:'

export function historySearchMessageId(target: SessionSearchTarget): string {
  return target.messageId ?? SEARCH_TARGET_PREFIX + JSON.stringify(target)
}

export function historySearchTarget(messageId: string): SessionSearchTarget | undefined {
  if (!messageId.startsWith(SEARCH_TARGET_PREFIX)) return undefined
  try {
    const parsed = historySearchTargetSchema.safeParse(JSON.parse(messageId.slice(SEARCH_TARGET_PREFIX.length)))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}
