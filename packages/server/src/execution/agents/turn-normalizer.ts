import type { NormalizedEvent } from '@solus/contracts/types'

export interface TurnSummary {
  toolCallCount: number
  sawRateLimit: boolean
  sawProtocolError: boolean
  permissionDenials: Array<{ tool_name: string; tool_use_id: string }>
  executedModel?: string
}

export interface TurnNormalizer<Raw> {
  push(raw: Raw): NormalizedEvent[]
  interrupt(): void
  readonly summary: TurnSummary
}
