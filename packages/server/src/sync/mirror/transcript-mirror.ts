import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { AgentId, SessionRecord } from '@solus/contracts/types'
import type { SessionLoadMessage, WireSessionLoadMessage } from '@solus/contracts/session-history'
import { getDb, withTx } from '../../db'
import { getDatabase } from '../../db/database'
import { createLogger } from '../../logger'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { projectSessionHistory } from '../../data/sessions/result-projection'
import { getSessionRecord, isOrganizationWork } from '../../data/sessions/session-records'
import type { SharesMirrorPayload, ActivityMirrorPayload, TranscriptMirrorPayload } from '../runner-protocol'
import type { Activity } from '@solus/contracts/activity'
import type { Attribution, User } from '@solus/contracts/user'
import { cloudAccountOf, cloudUserIdOf } from '../../host/host-user'
import { sessionCloudCopyRefusal, sessionCloudSyncDecision } from '../../host/policy/host-policy-store'
import { activityFor } from '../../data/activity/activity'
import { session } from '../../data/sessions/schema'
import { appendDelivery, deliveryActorOf, type DeliveryDestination } from '../delivery-queue'
import { personMirrorScope, personOfMirrorScope } from '../../data/sessions/mirror-scope'
import { agentIdSchema } from '@solus/contracts/types'

const log = createLogger('main', 'transcript-mirror')


export const TRANSCRIPT_MIRROR_DEBOUNCE_MS = 2_000

export interface TranscriptSource {
  provider: AgentId
  projectPath?: string
}

export interface TranscriptMirrorDeps {
  shareRows?: (sessionId: string) => Promise<SharesMirrorPayload['rows']>
  loadSession: (provider: AgentId, sessionId: string, projectPath?: string) => Promise<SessionLoadMessage[]>
  debounceMs?: number
}

interface PendingSync extends TranscriptSource {
  timer: ReturnType<typeof setTimeout>
}

const hashRowSchema = z.object({ position: z.number(), hash: z.string() })
const sentActivityRowSchema = z.object({ activity_id: z.string() })

function hashOf(message: WireSessionLoadMessage): string {
  return createHash('sha1').update(JSON.stringify(message)).digest('hex')
}

function publishedDestinationOf(record: SessionRecord | null): DeliveryDestination | null {
  return isOrganizationWork(record) ? { organizationId: record.organizationId, actorUserId: deliveryActorOf(record.ownerKey) } : null
}

export async function publishedDestination(sessionId: string): Promise<DeliveryDestination | null> {
  return publishedDestinationOf(await getSessionRecord(ANY_ORGANIZATION, sessionId))
}

function cloudCopyAccountOf(record: SessionRecord): string | null {
  const accountId = cloudAccountOf(record.ownerKey)
  return accountId && sessionCloudSyncDecision(record.organizationId, { accountId }).allowed ? accountId : null
}

export async function mirrorDestination(sessionId: string): Promise<DeliveryDestination | null> {
  return mirrorDestinationOf(await getSessionRecord(ANY_ORGANIZATION, sessionId))
}

export function mirrorDestinationOf(record: SessionRecord | null): DeliveryDestination | null {
  if (!record) return null
  const published = publishedDestinationOf(record)
  if (published) return sessionCloudCopyRefusal(record.organizationId) ? null : published
  const accountId = cloudCopyAccountOf(record)
  return accountId ? { organizationId: personMirrorScope(accountId), actorUserId: accountId } : null
}

export async function turnDiffDestination(sessionId: string): Promise<DeliveryDestination | null> {
  const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
  if (!record) return null
  const accountId = cloudCopyAccountOf(record)
  if (!accountId) return null
  return publishedDestinationOf(record) ?? { organizationId: personMirrorScope(accountId), actorUserId: accountId }
}

export class TranscriptMirror {
  private readonly pending = new Map<string, PendingSync>()
  private readonly running = new Map<string, Promise<void>>()
  private disposed = false

  constructor(private readonly deps: TranscriptMirrorDeps) {}

  touch(sessionId: string, source: TranscriptSource): void {
    if (this.disposed) return
    const existing = this.pending.get(sessionId)
    if (existing) clearTimeout(existing.timer)
    const timer = setTimeout(() => { void this.flushNow(sessionId) }, this.deps.debounceMs ?? TRANSCRIPT_MIRROR_DEBOUNCE_MS)
    timer.unref?.()
    this.pending.set(sessionId, { provider: source.provider, projectPath: source.projectPath, timer })
  }

  async flushNow(sessionId: string): Promise<number> {
    const entry = this.pending.get(sessionId)
    if (!entry) {
      await this.running.get(sessionId)
      return 0
    }
    clearTimeout(entry.timer)
    this.pending.delete(sessionId)
    const previous = this.running.get(sessionId) ?? Promise.resolve()
    let lastSeq = 0
    const run = previous.then(() => this.sync(sessionId, entry)).then((seq) => { lastSeq = seq }).catch((error) => {
      log.warn('transcript_mirror_sync_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
    })
    this.running.set(sessionId, run)
    await run
    if (this.running.get(sessionId) === run) this.running.delete(sessionId)
    return lastSeq
  }

  dispose(): void {
    this.disposed = true
    for (const entry of this.pending.values()) clearTimeout(entry.timer)
    this.pending.clear()
  }

  private async sync(sessionId: string, source: TranscriptSource): Promise<number> {
    if (this.disposed) return 0
    const destination = await mirrorDestination(sessionId)
    if (!destination) return 0
    const messages = projectSessionHistory(await this.deps.loadSession(source.provider, sessionId, source.projectPath)).map(cloudMessage)
    const activity = await activityFor(ANY_ORGANIZATION, { kind: 'session', id: sessionId })
    const hashes = messages.map(hashOf)
    let lastSeq = 0
    const firstSync = !getDb().prepare('SELECT 1 FROM transcript_mirror_rows WHERE session_id = ? LIMIT 1').get(sessionId)
    const isPersonal = personOfMirrorScope(destination.organizationId) !== null
    const shareRows = firstSync && !isPersonal && this.deps.shareRows ? await this.deps.shareRows(sessionId) : null
    withTx(() => {
      const known = hashRowSchema.array().parse(getDb().prepare('SELECT position, hash FROM transcript_mirror_rows WHERE session_id = ?').all(sessionId))
      const knownHashByPosition = new Map(known.map((row) => [row.position, row.hash]))
      const changedPositions: number[] = []
      for (let position = 0; position < messages.length; position++) {
        if (knownHashByPosition.get(position) !== hashes[position]) changedPositions.push(position)
      }
      const knownEnd = known.reduce((end, row) => Math.max(end, row.position + 1), 0)
      const truncated = knownEnd > messages.length
      if (changedPositions.length > 0 || truncated) {
        const items: Array<{ key: string; payload: TranscriptMirrorPayload }> = changedPositions.map((position) => ({
          key: `${sessionId}:${position}`,
          payload: { sessionId, position, message: messages[position] },
        }))
        if (truncated) items.push({ key: `${sessionId}:truncate`, payload: { sessionId, truncateFrom: messages.length } })
        lastSeq = appendDelivery(destination, 'transcript', items).lastSeq
        const remember = getDb().prepare('INSERT INTO transcript_mirror_rows(session_id, position, hash) VALUES (?, ?, ?) ON CONFLICT(session_id, position) DO UPDATE SET hash = excluded.hash')
        for (const position of changedPositions) remember.run(sessionId, position, hashes[position])
        if (truncated) getDb().prepare('DELETE FROM transcript_mirror_rows WHERE session_id = ? AND position >= ?').run(sessionId, messages.length)
        log.info('transcript_mirrored', { sessionId, organizationId: destination.organizationId, provider: source.provider, changed: changedPositions.length, total: messages.length, truncated })
      }
      lastSeq = Math.max(lastSeq, this.appendNewActivity(sessionId, destination, activity))
      if (shareRows) {
        const payload: SharesMirrorPayload = { resource: { kind: 'session', id: sessionId }, rows: shareRows }
        lastSeq = Math.max(lastSeq, appendDelivery(destination, 'shares', [{ key: `session:${sessionId}`, payload }]).lastSeq)
      }
    })
    return lastSeq
  }

  private appendNewActivity(sessionId: string, destination: DeliveryDestination, activity: Activity[]): number {
    const sent = new Set(sentActivityRowSchema.array().parse(getDb().prepare('SELECT activity_id FROM activity_mirror_rows WHERE session_id = ?').all(sessionId)).map((row) => row.activity_id))
    const unsent = activity.filter((entry) => !sent.has(entry.id))
    if (unsent.length === 0) return 0
    const items: Array<{ key: string; payload: ActivityMirrorPayload }> = unsent.map((entry) => ({
      key: entry.id,
      payload: { activity: { ...cloudActivity(entry), subject: { kind: 'session', id: sessionId } } },
    }))
    const { lastSeq } = appendDelivery(destination, 'activity', items)
    const remember = getDb().prepare('INSERT INTO activity_mirror_rows(session_id, activity_id) VALUES (?, ?) ON CONFLICT DO NOTHING')
    for (const entry of unsent) remember.run(sessionId, entry.id)
    log.info('session_activity_mirrored', { sessionId, organizationId: destination.organizationId, count: unsent.length })
    return lastSeq
  }
}

const interruptedRowSchema = z.object({
  session_id: z.string(),
  provider: agentIdSchema,
  project_path: z.string(),
})

export interface OwnSessionSource extends TranscriptSource {
  sessionId: string
}

export async function listOwnInterruptedSessions(): Promise<OwnSessionSource[]> {
  const rows = interruptedRowSchema.array().parse(await getDatabase().all(sql`
    SELECT session_id, provider, project_path FROM ${session}
    WHERE publication = 'published' AND status = 'interrupted' AND runner_host_id IS NULL AND started_at IS NOT NULL
  `))
  return rows.map((row) => ({ sessionId: row.session_id, provider: row.provider, projectPath: row.project_path }))
}

const cloudCopyRowSchema = z.object({ session_id: z.string() })

export async function listUnmirroredCloudSessions(): Promise<OwnSessionSource[]> {
  const rows = cloudCopyRowSchema.array().parse(getDb().prepare(`
    SELECT session_id FROM session_storage WHERE pushed_head IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM transcript_mirror_rows mirrored WHERE mirrored.session_id = session_storage.session_id)
  `).all())
  const sessions: OwnSessionSource[] = []
  for (const row of rows) {
    const record = await getSessionRecord(ANY_ORGANIZATION, row.session_id)
    if (record && record.runnerHostId === null) sessions.push({ sessionId: record.sessionId, provider: record.provider, projectPath: record.projectPath })
  }
  return sessions
}

function cloudUser(user: User): User {
  return { ...user, id: cloudUserIdOf(user.id) }
}

function cloudAttribution(by: Attribution): Attribution {
  if (by.kind === 'user') return { ...by, user: cloudUser(by.user) }
  if ((by.kind === 'agent' || by.kind === 'automation' || by.kind === 'service') && by.for) return { ...by, for: cloudUser(by.for) }
  return by
}

function cloudMessage(message: WireSessionLoadMessage): WireSessionLoadMessage {
  if (!message.author && !message.suggestedBy) return message
  const mapped = { ...message }
  if (mapped.author) mapped.author = cloudUser(mapped.author)
  if (mapped.suggestedBy) mapped.suggestedBy = cloudUser(mapped.suggestedBy)
  return mapped
}

function cloudActivity(entry: Activity): Activity {
  const mapped: Activity = { ...entry, by: cloudAttribution(entry.by) }
  if ((mapped.kind === 'shared' || mapped.kind === 'mentioned') && mapped.userId) mapped.userId = cloudUserIdOf(mapped.userId)
  return mapped
}
