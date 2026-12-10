import { sql } from 'drizzle-orm'
import { formatSessionCloudScope } from '@solus/contracts/session-repositories'
import { getDatabase, type Db } from '../../db/database'
import { activity } from '../activity/schema'
import { personMirrorScope } from './mirror-scope'
import { moveSessionToOrganization } from './session-records'
import { readSessionRepository } from './session-repositories'
import { session, sessionArtifactCopies, sessionDigests, sessionExecutions, sessionRepositories } from './schema'
import { sessionTranscripts, sessionTurnDiffs } from './transcript-schema'

export const RUNNING_SESSION_HOLDS_MOVE_MS = 10 * 60_000

export type PersonalSessionMove = 'moved' | 'not-found' | 'no-copy' | 'running'

const SESSION_CONTENT_TABLES = [sessionTranscripts, sessionTurnDiffs, sessionExecutions, sessionDigests, sessionArtifactCopies]

export interface PersonalSessionMoveRequest {
  sessionId: string
  accountId: string
  organizationId: string
}

export async function movePersonalSession({ sessionId, accountId, organizationId }: PersonalSessionMoveRequest): Promise<PersonalSessionMove> {
  const personalScope = personMirrorScope(accountId)
  const outcome = await getDatabase().transaction(async (db): Promise<PersonalSessionMove> => {
    const record = await db.get<{ last_activity_at: number }>(sql`
      SELECT last_activity_at FROM ${session} WHERE session_id = ${sessionId} AND organization_id = ${personalScope}
    `)
    if (!record) return 'not-found'
    const repository = await readSessionRepository(db, formatSessionCloudScope('person', accountId), sessionId)
    if (!repository?.head) return 'no-copy'
    if (repository.running_host_id && record.last_activity_at > Date.now() - RUNNING_SESSION_HOLDS_MOVE_MS) return 'running'
    const members = await db.all<{ session_id: string }>(sql`
      SELECT session_id FROM ${session}
      WHERE organization_id = ${personalScope} AND (session_id = ${sessionId} OR root_session_id = ${sessionId} OR parent_session_id = ${sessionId})
    `)
    for (const member of members) {
      await moveSessionContent(db, member.session_id, accountId, organizationId)
      await moveSessionToOrganization(member.session_id, personalScope, organizationId)
    }
    return 'moved'
  })
  if (outcome === 'moved') for (const listener of movedListeners) listener(sessionId, accountId)
  return outcome
}

async function moveSessionContent(db: Db, sessionId: string, accountId: string, organizationId: string): Promise<void> {
  const personalScope = personMirrorScope(accountId)
  for (const table of SESSION_CONTENT_TABLES) {
    await db.run(sql`UPDATE ${table} SET organization_id = ${organizationId} WHERE session_id = ${sessionId} AND organization_id = ${personalScope}`)
  }
  await db.run(sql`
    UPDATE ${activity} SET organization_id = ${organizationId}
    WHERE subject_kind = 'session' AND subject_id = ${sessionId} AND organization_id = ${personalScope}
  `)
  await db.run(sql`
    UPDATE ${sessionRepositories} SET cloud_scope = ${formatSessionCloudScope('organization', organizationId)}, running_host_id = NULL
    WHERE session_id = ${sessionId} AND cloud_scope = ${formatSessionCloudScope('person', accountId)}
  `)
}

type MovedListener = (sessionId: string, accountId: string) => void
const movedListeners = new Set<MovedListener>()

export function onPersonalSessionMoved(listener: MovedListener): () => void {
  movedListeners.add(listener)
  return () => { movedListeners.delete(listener) }
}
