import type { Plan, Session } from '@solus/contracts/types'

export function pendingPlanForPrompt(
  session: Session | undefined,
  plans: Record<string, Plan>,
): Plan | null {
  if (session?.status !== 'awaiting_plan') return null

  for (let index = session.messages.length - 1; index >= 0; index--) {
    const message = session.messages[index]
    if (message.role !== 'plan' || !message.planId) continue
    const plan = plans[message.planId]
    if (plan?.status === 'pending' && plan.questionId && plan.options?.length) {
      return plan
    }
  }

  return null
}
