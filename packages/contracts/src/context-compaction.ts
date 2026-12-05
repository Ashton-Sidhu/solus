import type { ContextCompaction } from './types'
import { formatTokens } from './token-count'

export interface CompactionDividerText {
  label: string
  detail: string | null
}

export function compactionDividerText(compaction: ContextCompaction): CompactionDividerText {
  if (compaction.isRunning) return { label: 'Compacting context', detail: null }
  const label = compaction.trigger === 'auto'
    ? 'Context compacted automatically'
    : compaction.trigger === 'manual' ? 'Context compacted on request' : 'Context compacted'
  const { preTokens, postTokens } = compaction
  let detail: string | null = null
  if (preTokens !== undefined && postTokens !== undefined) {
    detail = `${formatTokens(preTokens)} → ${formatTokens(postTokens)} tokens`
  } else if (preTokens !== undefined) {
    detail = `from ${formatTokens(preTokens)} tokens`
  }
  return { label, detail }
}
