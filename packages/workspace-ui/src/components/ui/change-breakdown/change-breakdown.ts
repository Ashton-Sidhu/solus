import type { ChangeBreakdownPart } from '@solus/client-core/change-breakdown'

export function churnShares(parts: readonly ChangeBreakdownPart[]): number[] {
  const churn = parts.map((part) => part.additions + part.deletions)
  const largest = Math.max(1, ...churn)
  return churn.map((value) => Math.max(4, Math.round((value / largest) * 100)))
}
