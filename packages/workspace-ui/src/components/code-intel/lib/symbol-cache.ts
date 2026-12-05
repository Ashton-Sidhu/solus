import type { CodeIntelSymbolResult } from '@solus/contracts/code-intel'

export function canReuseSymbolAnswer(result: CodeIntelSymbolResult | undefined): boolean {
  if (!result?.ok) return false
  if (result.symbol !== null) return true
  return result.freshness === 'fresh' && result.language?.state === 'ready'
}
