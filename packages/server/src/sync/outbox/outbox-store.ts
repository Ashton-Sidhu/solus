import { sql, type SQL } from 'drizzle-orm'
import { getDatabase } from '../../db/database'
import { outboxOps } from '../../db/host-tables'
import { claimAppliedOperation } from '../../data/receipts/operation-receipts'
import { getSessionRecord } from '../../data/sessions/session-records'
import { scopeClause } from '../../data/scope'
import { ulid } from '@solus/contracts/ulid'
import { createLogger } from '../../logger'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { ANY_ORGANIZATION, organizationForNew, recordScopeOf } from '../../admission/principal'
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

export interface OutboxOwner {
  organizationId: string
  ownerKey: string
}

export type OutboxApplier = (op: OutboxOp, actor: Actor) => Promise<void>

export class PermanentApplyError extends Error {}

const appliers = new Map<OutboxDomain, OutboxApplier>()

export function registerOutboxApplier(domain: OutboxDomain, applier: OutboxApplier): void {
  appliers.set(domain, applier)
}

export const WAITING_WRITE_NOTE = 'It waits on this host and has not arrived yet: a desktop or web client of this person delivers it when it is connected to both hosts, and the host that receives it can refuse it.'

export async function outboxOwnerOf(actor: Actor, sessionId: string | undefined): Promise<OutboxOwner> {
  const ownerKey = ownerKeyOf(actor)
  if (ownerKey) return { organizationId: organizationForNew(actor.principal), ownerKey }
  const session = sessionId ? await getSessionRecord(ANY_ORGANIZATION, sessionId) : null
  return session
    ? { organizationId: session.organizationId, ownerKey: session.ownerKey }
    : { organizationId: organizationForNew(actor.principal), ownerKey: hostUserKey() }
}

function ownedBy(actor: Actor): SQL {
  return sql`created_by = ${ownerKeyOf(actor)} AND ${scopeClause(recordScopeOf(actor.principal))}`
}

export async function recordOutboxOp(actor: Actor, input: {
  domain: OutboxDomain
  resourceId: string
  name: string
  payload: unknown
  sessionId?: string
}): Promise<OutboxOp> {
  const owner = await outboxOwnerOf(actor, input.sessionId)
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
  await getDatabase().run(sql`
    INSERT INTO ${outboxOps} (id, organization_id, created_by, domain, resource_id, name, payload, session_id, recorded_at, state)
    VALUES (${op.id}, ${owner.organizationId}, ${owner.ownerKey}, ${op.domain}, ${op.resourceId}, ${op.name}, ${JSON.stringify(op.payload)}, ${op.sessionId ?? null}, ${now}, 'pending')
  `)
  log.info('outbox_op_recorded', { opId: op.id, domain: op.domain, resourceId: op.resourceId, name: op.name })
  emitChanged()
  return op
}

async function readOps(condition: SQL): Promise<OutboxOp[]> {
  const rows = z.array(outboxOpRowSchema).parse(await getDatabase().all(sql`SELECT * FROM ${outboxOps} WHERE ${condition} ORDER BY id`))
  return rows.map(opFromRow)
}

export function listOutboxOps(actor: Actor): Promise<OutboxOp[]> {
  return readOps(ownedBy(actor))
}

export function pendingOutboxOps(owner: OutboxOwner, domain: OutboxDomain): Promise<OutboxOp[]> {
  return readOps(sql`created_by = ${owner.ownerKey} AND organization_id = ${owner.organizationId} AND domain = ${domain} AND state = 'pending'`)
}

export async function settleOutboxOps(actor: Actor, appliedIds: string[], failures: Array<{ id: string; error: string }>): Promise<void> {
  if (!appliedIds.length && !failures.length) return
  await getDatabase().transaction(async (tx) => {
    for (const id of appliedIds) await tx.run(sql`DELETE FROM ${outboxOps} WHERE id = ${id} AND ${ownedBy(actor)}`)
    for (const failure of failures) {
      await tx.run(sql`UPDATE ${outboxOps} SET state = 'failed', error = ${failure.error} WHERE id = ${failure.id} AND ${ownedBy(actor)}`)
    }
  })
  log.info('outbox_ops_settled', { applied: appliedIds.length, failed: failures.map((failure) => failure.id) })
  emitChanged()
}

export async function applyOutboxOps(ops: OutboxOp[], actor: Actor): Promise<OutboxApplyResult> {
  const ownerKey = ownerKeyOf(actor)
  if (!ownerKey) throw new Error('Only a person can deliver a write.')
  const result: OutboxApplyResult = { applied: [], failed: [] }
  for (const op of ops) {
    try {
      await getDatabase().transaction(async (tx) => {
        if (!(await claimAppliedOperation(tx, ownerKey, op.id, op.resourceId))) return
        const applier = appliers.get(op.domain)
        if (!applier) throw new Error(`No applier registered for domain "${op.domain}".`)
        await applier(op, actor)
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
