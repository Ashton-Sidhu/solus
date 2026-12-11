import type { SessionExecution } from '@solus/contracts/session-execution'
import { readSessionExecutions } from '../data/sessions/session-executions'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { formatSessionCloudScope } from '@solus/contracts/session-repositories'
import { getDatabase, type Db } from '../db/database'
import { createLogger } from '../logger'
import { PermanentApplyError } from './outbox/outbox-store'
import { runnerDeliveryCursors } from './outbox/schema'
import { getSessionRecord, moveSessionToOrganization, upsertSessionRecord } from '../data/sessions/session-records'
import { writeReportedSessionState } from '../data/sessions/session-states'
import { readSessionRepository } from '../data/sessions/session-repositories'
import { session } from '../data/sessions/schema'
import { applyMirrorItem } from './mirror/mirror-sinks'
import { personMirrorScope, personOfMirrorScope } from '../data/sessions/mirror-scope'
import type { ShareManager } from '../sharing/share-manager'
import type { Principal } from '../admission/principal'
import type { SessionRecordUpsert } from '@solus/contracts/types'
import { unknownKindError, type RunnerDeliverItem, type RunnerDeliverRequest, type RunnerDeliverResponse } from '@solus/contracts/runner-delivery'
import { webhookAdminMirrorPayloadSchema, type WebhookAdminPort } from '@solus/contracts/webhook-admin'
import {
  activityMirrorPayloadSchema,
  deliveryKindSchema,
  personalSessionPayloadSchema,
  type PersonalSessionPayload,
  sessionRecordUpsertWireSchema,
  type DeliveryKind,
  transcriptMirrorPayloadSchema,
  turnDiffMirrorPayloadSchema,
} from './runner-protocol'


const log = createLogger('main', 'runner-intake')


export type RunnerPrincipal = Extract<Principal, { kind: 'runner' }>

export interface RunnerIntakeDeps {
  shares?: ShareManager
  onTranscriptChanged?: (sessionId: string, mirrorScope: string) => void
  onCloudCopyChanged?: (sessionId: string, accountId: string) => void
  onExecutionChanged?: (sessionId: string, runnerHostId: string, execution: SessionExecution) => void
  webhookAdmin?: WebhookAdminPort
}

const cursorRowSchema = z.object({ last_seq: z.number() })

async function readCursor(db: Db, runner: RunnerPrincipal): Promise<number> {
  const row = cursorRowSchema.nullish().parse(await db.get(sql`
    SELECT last_seq FROM ${runnerDeliveryCursors}
    WHERE organization_id = ${runner.organizationId} AND host_id = ${runner.hostId} AND user_id = ${runner.ownerUserId}
  `))
  return row?.last_seq ?? 0
}

async function writeCursor(db: Db, runner: RunnerPrincipal, seq: number): Promise<void> {
  await db.run(sql`
    INSERT INTO ${runnerDeliveryCursors} (organization_id, host_id, user_id, last_seq, updated_at)
    VALUES (${runner.organizationId}, ${runner.hostId}, ${runner.ownerUserId}, ${seq}, ${Date.now()})
    ON CONFLICT (organization_id, host_id, user_id) DO UPDATE SET last_seq = excluded.last_seq, updated_at = excluded.updated_at
  `)
}

async function applySessionFacts(runner: RunnerPrincipal, upsert: SessionRecordUpsert, shares: ShareManager | undefined): Promise<void> {
  const { admissionId: _admissionId, privateToOwner, ...facts } = upsert
  const existing = await getSessionRecord(runner.organizationId, facts.sessionId)
  if (!existing) await moveSessionToOrganization(facts.sessionId, personMirrorScope(runner.ownerUserId), runner.organizationId)
  const record: SessionRecordUpsert = { ...facts, runnerHostId: runner.hostId }
  const stored = await upsertSessionRecord(runner.organizationId, record, { organizationId: runner.organizationId, published: true, ownerKey: runner.ownerUserId })
  if (shares && !existing && !privateToOwner) await shares.shareRunnerWrite({ kind: 'session', id: facts.sessionId }, runner, stored.ownerKey)
}

async function applyPersonalSession(runner: RunnerPrincipal, accountId: string, { record, state, view }: PersonalSessionPayload): Promise<void> {
  const { admissionId: _admissionId, privateToOwner: _privateToOwner, execution: _execution, ...facts } = record
  const repository = await readSessionRepository(getDatabase(), formatSessionCloudScope('person', accountId), facts.sessionId)
  if (repository?.last_run_host_id && repository.last_run_host_id !== runner.hostId) return
  await upsertSessionRecord(runner.organizationId, { ...facts, runnerHostId: runner.hostId }, { organizationId: runner.organizationId, ownerKey: accountId })
  if (!await getSessionRecord(runner.organizationId, facts.sessionId)) return
  await writeReportedSessionState({ sessionId: facts.sessionId, organizationId: runner.organizationId, personKey: accountId }, state, view)
}

const PERSONAL_KINDS: ReadonlySet<DeliveryKind> = new Set(['personal-session', 'transcript', 'turn-diff', 'activity'])

async function applyItem(runner: RunnerPrincipal, item: RunnerDeliverItem & { kind: DeliveryKind }, deps: RunnerIntakeDeps): Promise<void> {
  const origin = { organizationId: runner.organizationId, hostId: runner.hostId }
  if (personOfMirrorScope(runner.organizationId) && !PERSONAL_KINDS.has(item.kind)) throw new PermanentApplyError(`A personal delivery carries no ${item.kind} item`)
  switch (item.kind) {
    case 'session': {
      const facts = sessionRecordUpsertWireSchema.safeParse(item.payload)
      if (!facts.success) throw new PermanentApplyError(`Malformed session facts: ${facts.error.message}`)
      return applySessionFacts(runner, facts.data, deps.shares)
    }
    case 'personal-session': {
      const accountId = personOfMirrorScope(runner.organizationId)
      if (!accountId) throw new PermanentApplyError('An organization delivery carries no personal session')
      const payload = personalSessionPayloadSchema.safeParse(item.payload)
      if (!payload.success) throw new PermanentApplyError(`Malformed personal session: ${payload.error.message}`)
      return applyPersonalSession(runner, accountId, payload.data)
    }
    case 'webhooks': return applyWebhookAdminItem(runner, item, deps.webhookAdmin)
    default: return applyMirrorItem(origin, { kind: item.kind, payload: item.payload }, deps.shares)
  }
}

function isKnownKind(item: RunnerDeliverItem): item is RunnerDeliverItem & { kind: DeliveryKind } {
  return deliveryKindSchema.safeParse(item.kind).success
}

async function applyWebhookAdminItem(runner: RunnerPrincipal, item: RunnerDeliverItem, port: WebhookAdminPort | undefined): Promise<void> {
  const payload = webhookAdminMirrorPayloadSchema.safeParse(item.payload)
  if (!payload.success) throw new PermanentApplyError(`Malformed webhook records: ${payload.error.message}`)
  if (!port) return
  const outcome = await port.intake({ hostId: runner.hostId, organizationId: runner.organizationId, ...payload.data })
  if (!outcome.ok) throw new PermanentApplyError(`Solus Cloud refused the webhook records: ${outcome.error}`)
}

function changedSessionOf(item: RunnerDeliverItem): string | null {
  if (item.kind === 'transcript') {
    const transcript = transcriptMirrorPayloadSchema.safeParse(item.payload)
    return transcript.success ? transcript.data.sessionId : null
  }
  if (item.kind === 'turn-diff') {
    const diff = turnDiffMirrorPayloadSchema.safeParse(item.payload)
    return diff.success ? diff.data.sessionId : null
  }
  if (item.kind === 'activity') {
    const subject = activityMirrorPayloadSchema.safeParse(item.payload)
    return subject.success && subject.data.activity.subject.kind === 'session' ? subject.data.activity.subject.id : null
  }
  return null
}

async function sessionsInOrganizations(db: Db, runner: RunnerPrincipal, items: readonly RunnerDeliverItem[]): Promise<ReadonlySet<string>> {
  const sessionIds = personOfMirrorScope(runner.organizationId) ? [...new Set(items.flatMap((item) => changedSessionOf(item) ?? []))] : []
  if (!sessionIds.length) return new Set()
  const rows = await db.all<{ session_id: string }>(sql`
    SELECT session_id FROM ${session}
    WHERE session_id IN (${sql.join(sessionIds.map((id) => sql`${id}`), sql`, `)}) AND organization_id <> ${runner.organizationId}
  `)
  return new Set(rows.map((row) => row.session_id))
}

export async function applyRunnerDelivery(runner: RunnerPrincipal, request: RunnerDeliverRequest, deps: RunnerIntakeDeps = {}): Promise<RunnerDeliverResponse> {
  const changedSessions = new Set<string>()
  const executions = new Set<string>()
  const changedCopies = new Set<string>()
  const failed: RunnerDeliverResponse['failed'] = []
  const items = [...request.items].sort((a, b) => a.seq - b.seq)
  const unknownKinds = [...new Set(items.filter((item) => !isKnownKind(item)).map((item) => item.kind))]
  if (unknownKinds.length) log.warn('runner_unknown_kinds', { hostId: runner.hostId, organizationId: runner.organizationId, kinds: unknownKinds, batchSize: items.length })
  const lastSeq = await getDatabase().transaction(async (db) => {
    const cursor = await readCursor(db, runner)
    const movedSessions = await sessionsInOrganizations(db, runner, items)
    let lastSeq = cursor
    for (const item of items) {
      if (item.seq <= lastSeq) continue
      if (!isKnownKind(item)) {
        failed.push({ seq: item.seq, error: unknownKindError(item.kind) })
        lastSeq = item.seq
        continue
      }
      const contentSessionId = changedSessionOf(item)
      if (contentSessionId && movedSessions.has(contentSessionId)) {
        lastSeq = item.seq
        continue
      }
      await db.run(sql`SAVEPOINT runner_item`)
      try {
        await applyItem(runner, item, deps)
        await db.run(sql`RELEASE SAVEPOINT runner_item`)
        if (deps.onExecutionChanged && item.kind === 'session') {
          const facts = sessionRecordUpsertWireSchema.parse(item.payload)
          if (facts.execution) executions.add(facts.sessionId)
        }
        if (item.kind === 'personal-session') changedCopies.add(personalSessionPayloadSchema.parse(item.payload).record.sessionId)
        if (contentSessionId) changedSessions.add(contentSessionId)
      } catch (error) {
        await db.run(sql`ROLLBACK TO SAVEPOINT runner_item`)
        await db.run(sql`RELEASE SAVEPOINT runner_item`)
        const message = error instanceof Error ? error.message : String(error)
        const permanent = error instanceof PermanentApplyError
        log.warn('runner_item_failed', { hostId: runner.hostId, organizationId: runner.organizationId, seq: item.seq, kind: item.kind, permanent, error: message })
        if (!permanent) break
        failed.push({ seq: item.seq, error: message })
      }
      lastSeq = item.seq
    }
    if (lastSeq !== cursor) await writeCursor(db, runner, lastSeq)
    return lastSeq
  })
  for (const sessionId of changedSessions) deps.onTranscriptChanged?.(sessionId, runner.organizationId)
  for (const sessionId of changedCopies) deps.onCloudCopyChanged?.(sessionId, runner.ownerUserId)
  if (deps.onExecutionChanged && executions.size > 0) {
    const saved = await readSessionExecutions(runner.organizationId, [...executions])
    for (const [sessionId, { execution }] of saved) {
      if (execution) deps.onExecutionChanged(sessionId, runner.hostId, execution)
    }
  }
  return { lastSeq, failed }
}
