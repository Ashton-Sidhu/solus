import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { sessionRecord } from '@solus/contracts/solus-api/records'
import { INTERNAL_PRINCIPAL } from '../../admission/principal'
import { getDatabase } from '../../db/database'
import { createLogger } from '../../logger'
import { OBSERVATION_JOIN } from '../links/pull-request-observations'
import { resourceLinks } from '../links/schema'
import { sessionListContext } from '../workspace/tool-context'
import { session } from './schema'
import { changeSessionStates, followSolusApi, isHostCopy, sessionsToFollow, type SessionStateChange } from './session-lifecycle'
import { sessionIdentityOf } from './session-identity'

const log = createLogger('main', 'session-settlement')

type AutomaticChange = Extract<SessionStateChange, { kind: 'settle' | 'reopen-finished-task' }>

/** Makes an automatic change at home. For a session that the Solus API keeps, this cloud machine takes the state from there. */
export async function changeSessionsAutomatically(sessionIds: readonly string[], change: AutomaticChange): Promise<string[]> {
  const changed = [...(await changeSessionStates(sessionIds, change)).keys()]
  for (const sessionId of await sessionsToFollow(sessionIds, change)) {
    try {
      const home = await sessionListContext(sessionId, INTERNAL_PRINCIPAL)
      const identity = await sessionIdentityOf(sessionId)
      if (!home.remote || !identity) continue
      const { state } = sessionRecord(await home.operations.getSession(home.context, sessionId))
      if (await followSolusApi(sessionId, identity.organizationId, { state: state ?? null })) changed.push(sessionId)
    } catch (error) {
      log.info('session_state_follow_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return changed
}

const linkedSessionRowSchema = z.object({
  session_id: z.string(),
  open_links: z.coerce.number(),
  ended_at: z.string().nullable(),
  active_since: z.number().nullable(),
})

export async function settleSessionsWithEndedPullRequests(isSessionBusy: (sessionId: string) => boolean): Promise<string[]> {
  const rows = linkedSessionRowSchema.array().parse(await getDatabase().all(sql`
    SELECT resource_links.source_id AS session_id,
      SUM(resource_links.keeps_session) AS open_links,
      MAX(o.updated_at) AS ended_at,
      MAX(session_records.active_since) AS active_since
    FROM ${resourceLinks}
    JOIN ${session} ON session_records.session_id = resource_links.source_id
    ${OBSERVATION_JOIN}
    WHERE resource_links.source_kind = 'session' AND resource_links.target_kind = 'pr' AND resource_links.relation = 'pull-request'
      AND resource_links.status = 'active' AND session_records.settled_at IS NULL AND session_records.kept_open_at IS NULL AND NOT ${isHostCopy()}
    GROUP BY resource_links.source_id
  `))
  const ended = rows.filter((row) => {
    if (row.open_links > 0 || !row.ended_at || isSessionBusy(row.session_id)) return false
    const endedAt = Date.parse(row.ended_at)
    return Number.isFinite(endedAt) && endedAt >= (row.active_since ?? 0)
  })
  return changeSessionsAutomatically(ended.map((row) => row.session_id), { kind: 'settle', by: 'pull-request' })
}
