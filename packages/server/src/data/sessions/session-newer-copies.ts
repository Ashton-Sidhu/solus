import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { getDb } from '../../db'

/**
 * The newer copy note of a session (docs/plans/continue-on-another-host.md
 * decision 14): the installation id of a host that has a newer copy of it.
 * A host that served or pushed the session sets it; a prompt here then syncs
 * from that host first, with or without a `knownHead`; the sync clears it.
 */

const rowSchema = z.object({ host_id: z.string() })

export function markNewerCopy(sessionId: string, hostId: string, database: DatabaseSync = getDb()): void {
  database.prepare('INSERT INTO session_newer_copies (session_id, host_id, noted_at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET host_id = excluded.host_id, noted_at = excluded.noted_at')
    .run(sessionId, hostId, Date.now())
}

/** The host with a newer copy of the session; null when this host has no note. */
export function newerCopyOf(sessionId: string, database: DatabaseSync = getDb()): string | null {
  return rowSchema.nullish().parse(database.prepare('SELECT host_id FROM session_newer_copies WHERE session_id = ?').get(sessionId))?.host_id ?? null
}

/** This host is current: the note goes. */
export function clearNewerCopy(sessionId: string, database: DatabaseSync = getDb()): void {
  database.prepare('DELETE FROM session_newer_copies WHERE session_id = ?').run(sessionId)
}
