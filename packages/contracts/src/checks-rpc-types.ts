import type { PrChecksSummary } from './checks-types'
import type { RepoRef } from './providers'

export interface NumberedPrChecksSummary {
  number: number
  summary: PrChecksSummary
}

export interface PrChecksSnapshot {
  repo: RepoRef
  checks: NumberedPrChecksSummary[]
  loadFailed: boolean
}
