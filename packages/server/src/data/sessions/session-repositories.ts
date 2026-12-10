import { sql } from 'drizzle-orm'
import { formatSessionCloudScope, type SessionCloudScope, type SessionRepositoryFacts } from '@solus/contracts/session-repositories'
import type { Db } from '../../db/database'
import { storageRepositoryName } from '../storage-repository-name'
import { session, sessionRepositories } from './schema'

export interface SessionRepositoryRow {
  cloud_scope: string; session_id: string; owner_user_id: string; repository: string; storage_scope: string
  head: string | null; synced_turn: number; last_run_host_id: string | null; running_host_id: string | null
}

export function cloudSessionRepositoryName(scope: SessionCloudScope, sessionId: string): string {
  return storageRepositoryName('session', scope, sessionId)
}

export async function readSessionRepository(db: Db, scope: SessionCloudScope, sessionId: string): Promise<SessionRepositoryRow | undefined> {
  return db.get(sql`SELECT * FROM ${sessionRepositories} WHERE cloud_scope = ${scope} AND session_id = ${sessionId}`)
}

export async function createSessionRepository(db: Db, scope: SessionCloudScope, sessionId: string, ownerUserId: string, storageScope: string): Promise<SessionRepositoryRow> {
  const repository = cloudSessionRepositoryName(scope, sessionId)
  const created = await db.get<SessionRepositoryRow>(sql`INSERT INTO ${sessionRepositories} (cloud_scope, session_id, owner_user_id, repository, storage_scope)
    VALUES (${scope}, ${sessionId}, ${ownerUserId}, ${repository}, ${storageScope}) ON CONFLICT (cloud_scope, session_id) DO NOTHING RETURNING *`)
  return created ?? (await readSessionRepository(db, scope, sessionId))!
}

export async function wasMovedFromPerson(db: Db, accountId: string, sessionId: string): Promise<boolean> {
  const repository = cloudSessionRepositoryName(formatSessionCloudScope('person', accountId), sessionId)
  return !!await db.get(sql`SELECT 1 AS moved FROM ${session}
    JOIN ${sessionRepositories} ON session_repositories.session_id = session_records.session_id
      AND session_repositories.cloud_scope = 'organization:' || session_records.organization_id
    WHERE session_records.session_id = ${sessionId} AND session_repositories.repository = ${repository}`)
}

export function sessionCodeScope(row: Pick<SessionRepositoryRow, 'repository' | 'session_id' | 'owner_user_id'>, scope: SessionCloudScope): SessionCloudScope {
  const person = formatSessionCloudScope('person', row.owner_user_id)
  return row.repository === cloudSessionRepositoryName(person, row.session_id) ? person : scope
}

export function sessionRepositoryFacts(row: SessionRepositoryRow): SessionRepositoryFacts {
  return { head: row.head, syncedTurn: row.synced_turn, lastRunHostId: row.last_run_host_id, runningHostId: row.running_host_id }
}
