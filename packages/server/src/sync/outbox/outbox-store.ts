import { getDb, withTx } from '../../db'
import { getDatabase } from '../../db/database'
import { claimAppliedOperation } from '../../data/receipts/operation-receipts'
import { ulid } from '@solus/contracts/ulid'
import { createLogger } from '../../logger'
import { LOCAL_ORGANIZATION_ID } from '../../admission/principal'
import { hostUserKey } from '../../host/host-user'
import { z } from 'zod'
import type { OutboxApplyResult, OutboxDomain, OutboxOp } from '@solus/contracts/outbox-types'

const log = createLogger('main', 'outbox-store.ts')


const outboxOpRowSchema = z.object({
  id: z.string(),
  domain: z.enum(['tasks', 'works', 'sessions']),
  resource_id: z.string(),
  name: z.string(),
  payload: z.string(),
  session_id: z.string().nullable(),
  recorded_at: z.number(),
  state: z.enum(['pending', 'failed']),
  error: z.string().nullable(),
})

type OutboxOpRow = z.infer<typeof outboxOpRowSchema>

function opFromRow(row: OutboxOpRow): OutboxOp {
  const op: OutboxOp = {
    id: row.id,
    domain: row.domain,
    resourceId: row.resource_id,
    name: row.name,
    payload: z.unknown().parse(JSON.parse(row.payload)),
    recordedAt: row.recorded_at,
    state: row.state,
  }
  if (row.session_id !== null) op.sessionId = row.session_id
  if (row.error !== null) op.error = row.error
  return op
}

type OutboxChangedListener = () => void
const changedListeners = new Set<OutboxChangedListener>()

export function onOutboxChanged(listener: OutboxChangedListener): () => void {
  changedListeners.add(listener)
  return () => changedListeners.delete(listener)
}

function emitChanged(): void {
  for (const listener of changedListeners) {
    try {
      listener()
    } catch (error) {
      log.error('outbox_changed_listener_failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

export interface OutboxHome {
  organizationId: string
  ownerKey: string
}

export type OutboxApplier = (op: OutboxOp, home: OutboxHome) => Promise<void>

export class PermanentApplyError extends Error {}

const appliers = new Map<OutboxDomain, OutboxApplier>()

export function registerOutboxApplier(domain: OutboxDomain, applier: OutboxApplier): void {
  appliers.set(domain, applier)
}

export function recordOutboxOp(input: {
  domain: OutboxDomain
  resourceId: string
  name: string
  payload: unknown
  sessionId?: string
}): OutboxOp {
  const now = Date.now()
  const op: OutboxOp = {
    id: ulid(now),
    domain: input.domain,
    resourceId: input.resourceId,
    name: input.name,
    payload: input.payload,
    recordedAt: now,
    state: 'pending',
  }
  if (input.sessionId !== undefined) op.sessionId = input.sessionId
  getDb().prepare(`
    INSERT INTO outbox_ops(id, domain, resource_id, name, payload, session_id, recorded_at, state)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
  `).run(op.id, op.domain, op.resourceId, op.name, JSON.stringify(op.payload), op.sessionId ?? null, now)
  log.info('outbox_op_recorded', { opId: op.id, domain: op.domain, resourceId: op.resourceId, name: op.name })
  emitChanged()
  return op
}

export function listOutboxOps(): OutboxOp[] {
  const rows = z.array(outboxOpRowSchema).parse(getDb().prepare(`
    SELECT * FROM outbox_ops ORDER BY id
  `).all())
  return rows.map(opFromRow)
}

export function pendingOutboxOpsFor(domain: OutboxDomain, resourceId: string): OutboxOp[] {
  const rows = z.array(outboxOpRowSchema).parse(getDb().prepare(`
    SELECT * FROM outbox_ops
    WHERE domain = ? AND resource_id = ? AND state = 'pending'
    ORDER BY id
  `).all(domain, resourceId))
  return rows.map(opFromRow)
}

export function pendingOutboxOpsForDomain(domain: OutboxDomain): OutboxOp[] {
  const rows = z.array(outboxOpRowSchema).parse(getDb().prepare(`
    SELECT * FROM outbox_ops
    WHERE domain = ? AND state = 'pending'
    ORDER BY id
  `).all(domain))
  return rows.map(opFromRow)
}

export function ackOutboxOps(opIds: string[]): void {
  if (!opIds.length) return
  withTx(() => {
    const remove = getDb().prepare('DELETE FROM outbox_ops WHERE id = ?')
    for (const opId of opIds) remove.run(opId)
  })
  log.info('outbox_ops_acked', { count: opIds.length })
  emitChanged()
}

export function markOutboxOpsFailed(failures: Array<{ id: string; error: string }>): void {
  if (!failures.length) return
  withTx(() => {
    const update = getDb().prepare("UPDATE outbox_ops SET state = 'failed', error = ? WHERE id = ?")
    for (const failure of failures) update.run(failure.error, failure.id)
  })
  log.warn('outbox_ops_dead_lettered', { count: failures.length, opIds: failures.map((f) => f.id) })
  emitChanged()
}

export async function applyOutboxOps(ops: OutboxOp[]): Promise<OutboxApplyResult> {
  const result: OutboxApplyResult = { applied: [], failed: [] }
  for (const op of ops) {
    try {
      await getDatabase().transaction(async (tx) => {
        if (!(await claimAppliedOperation(tx, op.id, op.resourceId))) return
        const applier = appliers.get(op.domain)
        if (!applier) throw new Error(`No applier registered for domain "${op.domain}".`)
        await applier(op, { organizationId: LOCAL_ORGANIZATION_ID, ownerKey: hostUserKey() })
      })
      result.applied.push(op.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const permanent = error instanceof PermanentApplyError
      log.warn('outbox_op_apply_failed', { opId: op.id, domain: op.domain, name: op.name, permanent, error: message })
      result.failed.push({ id: op.id, error: message, permanent })
    }
  }
  return result
}
