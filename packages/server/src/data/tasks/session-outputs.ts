import type { IssueLinkInput } from '@solus/contracts/task-types'
import type { RecordScope } from '../../admission/principal'
import { listPlanRefsForSessions } from '../../plans/plan-index'
import { automationsOfSession } from '../automations/automations-store'
import { listWorkRefsForSessions } from '../works/works'


export async function readSessionOutputs(scope: RecordScope, sessionId: string): Promise<IssueLinkInput[]> {
  const [works, plans] = await Promise.all([
    listWorkRefsForSessions(scope, [sessionId]),
    listPlanRefsForSessions(scope, [sessionId]),
  ])
  return [
    ...works.filter((work) => work.type !== 'artifact')
      .map((work): IssueLinkInput => ({ kind: 'work', targetKey: work.id, title: work.title })),
    ...plans.map((plan): IssueLinkInput => ({
      kind: 'plan', targetScope: plan.sessionId, targetKey: plan.planToolUseId, title: plan.title,
    })),
    ...automationsOfSession(sessionId)
      .map((automation): IssueLinkInput => ({ kind: 'automation', targetKey: automation.id, title: automation.name })),
  ]
}
