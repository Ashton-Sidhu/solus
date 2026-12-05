import { MODEL_PROFILES } from '@solus/contracts/types'
import type { Session } from '@solus/contracts/types'

const DEFAULT_CONTEXT_WINDOW = 200_000

export function contextLimit(session: Session | null | undefined): number {
  if (!session) return DEFAULT_CONTEXT_WINDOW
  const usage = session.contextUsage
  if (usage?.windowTokens && usage.windowTokens > 0) return usage.windowTokens
  if (usage?.compactAtTokens && usage.compactAtTokens > 0) return usage.compactAtTokens
  if (session.run.modelConfig.contextWindow && session.run.modelConfig.contextWindow > 0) {
    return session.run.modelConfig.contextWindow
  }
  const provider = session.run.provider ?? 'claude-code'
  const model = session.sessionModel ?? session.run.modelConfig.modelId
  const profile = model ? MODEL_PROFILES[provider]?.[model] : undefined
  return profile?.defaultContextWindow ?? DEFAULT_CONTEXT_WINDOW
}

export function contextTokensUsed(session: Session | null | undefined): number {
  return session?.contextUsage?.usedTokens ?? 0
}

export function contextUsedFraction(used: number, limit: number): number {
  if (!limit || limit <= 0) return 0
  return Math.min(1, Math.max(0, used / limit))
}

export interface ContextCategoryRow {
  name: string
  tokens: number
  pct: number | null
  deferred: boolean
}

export function contextCategoryRows(
  session: Session | null | undefined,
  limit: number,
): ContextCategoryRow[] {
  const categories = session?.contextUsage?.categories
  if (!categories?.length) return []
  return categories.map((category) => ({
    name: category.name,
    tokens: category.tokens,
    pct: category.deferred || limit <= 0 ? null : Math.round((category.tokens / limit) * 100),
    deferred: category.deferred === true,
  }))
}

export { formatTokens } from '@solus/contracts/token-count'
