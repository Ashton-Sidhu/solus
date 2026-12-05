import type { Plan } from '@solus/contracts/types'

export function planTypeLabel(status: Plan['status']): string {
  if (status === 'pending') return 'plan'
  return status === 'accepted' ? 'plan accepted' : 'plan rejected'
}
