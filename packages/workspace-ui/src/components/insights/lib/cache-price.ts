const CACHE_RATE_RATIOS = {
  'claude-code': { read: 0.1, write: 1.25, output: 5 },
  codex: { read: 0.1, write: 1, output: 5 },
} as const

export interface PricedTokens {
  costUsd: number | null
  freshInputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
}

export interface CacheSavings {
  savedUsd: number
  writePremiumUsd: number
}

export function cacheSavings(provider: string | null, tokens: PricedTokens): CacheSavings | null {
  if (provider !== 'claude-code' && provider !== 'codex') return null
  if (tokens.costUsd == null || tokens.costUsd <= 0) return null
  const ratios = CACHE_RATE_RATIOS[provider]
  const weighted =
    tokens.freshInputTokens +
    tokens.cacheReadTokens * ratios.read +
    tokens.cacheWriteTokens * ratios.write +
    tokens.outputTokens * ratios.output
  if (weighted <= 0) return null
  const rate = tokens.costUsd / weighted
  return {
    savedUsd: tokens.cacheReadTokens * rate * (1 - ratios.read),
    writePremiumUsd: tokens.cacheWriteTokens * rate * (ratios.write - 1),
  }
}
