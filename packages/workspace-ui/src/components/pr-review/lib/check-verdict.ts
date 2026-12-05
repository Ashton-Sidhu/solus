import type { CheckItem } from '@solus/contracts/checks-types'
import { checkResultLabel, isFailing } from '../../prs/lib/checks'

export interface CheckVerdict {
  word: string
  icon: 'passed' | 'failed' | 'running' | 'pending'
}

export interface ChecksSummaryLine {
  text: string
  icon: 'passed' | 'failed' | 'running' | 'waiting'
}

export function checksSummary(checks: CheckItem[], waitingForApproval = 0): ChecksSummaryLine {
  let failed = 0
  let running = 0
  for (const check of checks) {
    const icon = checkVerdict(check).icon
    if (icon === 'failed') failed++
    else if (icon === 'running' || icon === 'pending') running++
  }
  if (failed > 0) return { text: `${failed} of ${checks.length} failing`, icon: 'failed' }
  if (waitingForApproval > 0) return { text: `${waitingForApproval} waiting for approval`, icon: 'waiting' }
  if (running > 0) return { text: `${running} of ${checks.length} running`, icon: 'running' }
  return { text: 'All checks passed', icon: 'passed' }
}

export function checkVerdict(item: CheckItem): CheckVerdict {
  if (item.inFlight) {
    return {
      word: 'running',
      icon: 'running',
    }
  }
  if (!item.conclusion) {
    return {
      word: 'queued',
      icon: 'pending',
    }
  }
  const hasFailed = isFailing(item)
  return {
    word: checkResultLabel(item).toLowerCase(),
    icon: hasFailed ? 'failed' : 'passed',
  }
}
