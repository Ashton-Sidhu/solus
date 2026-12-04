import { sql } from 'drizzle-orm'
import type { SessionRecord } from '@solus/contracts/types'
import type { LinkedSession, LinkedSessionTarget } from '@solus/contracts/linked-sessions'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'
import type { Actor } from '../../admission/actor'
import { ownerKeyOf } from '../../admission/actor'
import { visibleTo } from '../../admission/access'
import { recordScopeOf } from '../../admission/principal'
import { taskSessions } from '../tasks/task-sessions'
import { readSessionMetadataPage } from './session-records'
import { sessionsOfPullRequest } from './session-pull-requests'

export async function readLinkedSessions(actor: Actor, target: LinkedSessionTarget): Promise<LinkedSession[]> {
  const scope = recordScopeOf(actor.principal)
  const pr = target.kind === 'pull-request' ? pullRequestIdentityOf(target.url) : null
  const candidates = target.kind === 'issue'
    ? Object.values(await taskSessions(scope, target.taskId)).flatMap(rows => rows.map(row => row.sessionId))
    : pr ? await sessionsOfPullRequest(pr.repository, pr.number, scope) : []
  const ids = [...new Set(candidates)]
  const columns = { id: sql`session_records.session_id`, organization: sql`session_records.organization_id`, owner: sql`session_records.created_by` }
  const visible = visibleTo(actor, 'session', columns)
  const records: SessionRecord[] = []
  for (let start = 0; start < ids.length; start += 500) {
    const batch = ids.slice(start, start + 500)
    records.push(...await readSessionMetadataPage(
      sql`${visible} AND session_records.runner_host_id IS NULL
        AND ${columns.id} IN (${sql.join(batch.map(id => sql`${id}`), sql`, `)})`,
      batch.length, 'last_activity_at', { personKey: ownerKeyOf(actor), now: Date.now() },
    ))
  }
  return records.sort((a, b) => b.lastActivityAt - a.lastActivityAt || a.sessionId.localeCompare(b.sessionId))
    .map(record => ({
      sessionId: record.sessionId,
      projectPath: record.projectRoot || record.projectPath || '~',
      title: record.customTitle || record.title || '',
      archivedAt: record.view?.archivedAt ?? null,
      settled: record.state?.settledAt != null || record.view?.settledAt != null,
    }))
}
