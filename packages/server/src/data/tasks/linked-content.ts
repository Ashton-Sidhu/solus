import { createLogger } from '../../logger'
import { loadWork } from '../works/works'
import { findSession, getSessionController } from '../../execution/agents/tools/session-tools'
import type { IssueLinkedItemSnapshot, IssueSnapshot } from '@solus/contracts/task-types'
import type { RecordScope } from '../../admission/principal'

const log = createLogger('main', 'linked-content.ts')

export async function attachLinkedContent(scope: RecordScope, snapshot: IssueSnapshot): Promise<IssueSnapshot> {
  const linked: IssueLinkedItemSnapshot[] = []
  for (const link of snapshot.details.links) {
    if (link.kind === 'work') {
      const work = await loadWork(scope, link.targetKey).catch(() => null)
      if (!work) {
        log.warn('linked_work_unreadable', { taskId: snapshot.details.task.id, workId: link.targetKey })
        continue
      }
      linked.push({
        kind: 'work',
        key: work.id,
        scope: '',
        title: work.title,
        workType: work.type,
        content: work.content,
        updatedAt: work.updatedAt,
        contentVersion: work.contentVersion,
      })
    }
    if (link.kind === 'plan') {
      const content = await loadLinkedPlan(link.targetScope, link.targetKey)
      if (content === null) {
        log.warn('linked_plan_unreadable', {
          taskId: snapshot.details.task.id,
          planSessionId: link.targetScope,
          planToolUseId: link.targetKey,
        })
        continue
      }
      linked.push({
        kind: 'plan',
        key: link.targetKey,
        scope: link.targetScope,
        title: link.liveTitle ?? link.title,
        content,
      })
    }
  }
  return linked.length ? { ...snapshot, linked } : snapshot
}

async function loadLinkedPlan(sessionId: string, planToolUseId: string): Promise<string | null> {
  const controller = getSessionController()
  if (!controller || !sessionId || !planToolUseId) return null
  const meta = await findSession(sessionId)
  if (!meta) return null
  return controller.loadPlanContent(meta.provider, sessionId, meta.projectPath || meta.cwd, planToolUseId)
}
