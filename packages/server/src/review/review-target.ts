import type { IpcContext } from '@solus/contracts/types'
import { createHash } from 'node:crypto'
export function reviewedSessionId(ctx: Pick<IpcContext, 'session'>): string | null {
  return ctx.session.agentSessionId ? ctx.session.sessionId : null
}

export function fingerprintReviewPatch(patch: string): string {
  return createHash('sha256').update(patch).digest('hex')
}
