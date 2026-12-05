import { z } from 'zod'
import type { SessionContinuationTarget, SessionContinuationTargetsResult } from '@solus/contracts/session-continuation'
import type { Actor } from '../../admission/actor'
import type { SessionContinuations } from '../../execution/sessions/session-continuations'
import type { SolusServer } from '../server'

const sessionRequest = z.object({ sessionId: z.string().min(1) })
const continueRequest = z.object({
  sessionId: z.string().min(1),
  targetHostId: z.string().min(1),
  questionId: z.string().min(1).optional(),
  nextPrompt: z.string().max(20_000).optional(),
})

export function registerSessionContinuationHandlers(
  server: SolusServer,
  continuations: Pick<SessionContinuations, 'continue' | 'cancel' | 'dismiss'>,
  targets: (sessionId: string, actor: Actor) => Promise<SessionContinuationTarget[]>,
  stayingChangedFiles: (sessionId: string) => Promise<number>,
): void {
  server.register('sessionContinuationTargets', async ([request], ctx) => {
    const { sessionId } = sessionRequest.parse(request)
    const [found, staying] = await Promise.all([targets(sessionId, ctx.actor), stayingChangedFiles(sessionId).catch(() => 0)])
    const result: SessionContinuationTargetsResult = { targets: found }
    if (staying > 0) result.stayingChangedFiles = staying
    return result
  })
  server.register('sessionContinue', ([request], ctx) => continuations.continue(continueRequest.parse(request), ctx.actor))
  server.register('sessionContinueCancel', ([request]) => { continuations.cancel(sessionRequest.parse(request).sessionId) })
  server.register('sessionContinuationDismiss', ([request]) => { continuations.dismiss(sessionRequest.parse(request).sessionId) })
}
