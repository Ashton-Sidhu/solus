import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { sessionAttachedFolderSchema } from '@solus/contracts/codebases'
import { getDatabase } from '../../db/database'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { session } from './schema'

const protectionRow = z.object({
  session_id: z.string(),
  cwd: z.string().nullable(),
  attached_folders: z.string(),
  protected: z.union([z.boolean(), z.number()]).transform(Boolean),
})

/** Include unloaded sessions, sessions admitted before the provider starts, and attached folders. */
export async function readWorktreeCleanupProtection(since: number, ownerSessionId: string | null) {
  const protects = sql`(settled_at IS NULL OR settled_at >= ${since} OR last_activity_at >= ${since}
    OR status = 'running' OR (organization_id <> ${LOCAL_ORGANIZATION_ID} AND publication = 'published'))`
  const rows = protectionRow.array().parse(await getDatabase().all(sql`
    SELECT session_id, cwd, attached_folders, ${protects} AS protected FROM ${session}
    WHERE ${protects} OR session_id = ${ownerSessionId}
  `))
  return rows.map((row) => ({
    sessionId: row.session_id,
    isProtected: row.protected,
    directories: [
      ...(row.cwd ? [row.cwd] : []),
      ...sessionAttachedFolderSchema.array().parse(JSON.parse(row.attached_folders)).map(({ path }) => path),
    ],
  }))
}
