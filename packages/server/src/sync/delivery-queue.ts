import { z } from 'zod'
import { getDb, withTx } from '../db'
import { createLogger } from '../logger'
import { cloudAccountOf, isHostUserKey } from '../host/host-user'
import type { SessionRecordUpsert } from '@solus/contracts/types'
import { deliveryKindSchema, wireRecordOf, type DeliveryKind, type PersonalSessionPayload, type SessionRecordUpsertWire } from './runner-protocol'

const log = createLogger('main', 'delivery-queue')


export interface DeliveryDestination {
  organizationId: string
  actorUserId: string
}

export interface DeliveryItem {
  seq: number
  kind: DeliveryKind
  payload: unknown
}

export interface DeliveryAppendResult {
  count: number
  lastSeq: number
}

const rowSchema = z.object({ seq: z.number(), kind: deliveryKindSchema, payload: z.string() })
const destinationRowSchema = z.object({ organization_id: z.string(), user_id: z.string() })

type QueuedListener = () => void
const listeners = new Set<QueuedListener>()

export function onDeliveryQueued(listener: QueuedListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function emitQueued(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch (error) {
      log.error('delivery_queued_listener_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

const DELIVERY_SEQ_KEY = 'runner_delivery_seq'
const seqRowSchema = z.object({ value: z.string().nullable() })

function nextDeliverySeq(count = 1): number {
  const row = seqRowSchema.nullish().parse(getDb().prepare('SELECT value FROM kv WHERE key = ?').get(DELIVERY_SEQ_KEY))
  const next = (row?.value ? Number(row.value) : 0) + 1
  getDb().prepare('INSERT INTO kv(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(DELIVERY_SEQ_KEY, String(next + count - 1))
  return next
}

export function deliveryActorOf(ownerKey: string): string {
  return ownerKey === '' || isHostUserKey(ownerKey) ? '' : cloudAccountOf(ownerKey) ?? ''
}

export function appendDelivery(destination: DeliveryDestination, kind: DeliveryKind, items: ReadonlyArray<{ key: string; payload: unknown }>): DeliveryAppendResult {
  if (items.length === 0) return { count: 0, lastSeq: 0 }
  let lastSeq = 0
  withTx(() => {
    const insert = getDb().prepare('INSERT INTO delivery_queue(seq, kind, key, payload, organization_id, user_id) VALUES (?, ?, ?, ?, ?, ?)')
    const firstSeq = nextDeliverySeq(items.length)
    items.forEach((item, index) => {
      lastSeq = firstSeq + index
      insert.run(lastSeq, kind, item.key, JSON.stringify(item.payload), destination.organizationId, destination.actorUserId)
    })
  })
  emitQueued()
  return { count: items.length, lastSeq }
}

export function queueSessionFacts(destination: DeliveryDestination, facts: SessionRecordUpsert): number {
  const record = wireRecordOf(facts)
  let seq = 0
  withTx(() => {
    const existing = z.object({ seq: z.number(), payload: z.string() }).nullish().parse(
      getDb().prepare("SELECT seq, payload FROM delivery_queue WHERE kind = 'session' AND key = ? AND error IS NULL").get(record.sessionId),
    )
    let merged = record
    if (existing) {
      const queued = z.custom<SessionRecordUpsertWire>().parse(JSON.parse(existing.payload))
      merged = { ...queued, ...record, lastActivityAt: Math.max(queued.lastActivityAt, record.lastActivityAt) }
      if (queued.execution && (!record.execution || queued.execution.revision > record.execution.revision)) {
        merged.execution = queued.execution
      }
      getDb().prepare('DELETE FROM delivery_queue WHERE seq = ?').run(existing.seq)
    }
    seq = nextDeliverySeq()
    getDb().prepare("INSERT INTO delivery_queue(seq, kind, key, payload, organization_id, user_id) VALUES (?, 'session', ?, ?, ?, ?)")
      .run(seq, record.sessionId, JSON.stringify(merged), destination.organizationId, destination.actorUserId)
  })
  emitQueued()
  return seq
}

export function queuePersonalSession(destination: DeliveryDestination, payload: PersonalSessionPayload): void {
  withTx(() => {
    getDb().prepare("DELETE FROM delivery_queue WHERE kind = 'personal-session' AND key = ? AND error IS NULL").run(payload.record.sessionId)
    appendDelivery(destination, 'personal-session', [{ key: payload.record.sessionId, payload: { ...payload, record: wireRecordOf(payload.record) } }])
  })
}

const sizeRowSchema = z.object({ seq: z.number(), size: z.number() })

export function listDelivery(destination: DeliveryDestination, limit: number, maxBytes = Number.POSITIVE_INFINITY): DeliveryItem[] {
  const sizes = sizeRowSchema.array().parse(getDb().prepare(`
    SELECT seq, length(payload) AS size FROM delivery_queue
    WHERE organization_id = ? AND user_id = ? AND error IS NULL
    ORDER BY seq LIMIT ?
  `).all(destination.organizationId, destination.actorUserId, limit))
  let count = 0
  let total = 0
  for (const row of sizes) {
    if (count > 0 && total + row.size > maxBytes) break
    total += row.size
    count += 1
  }
  const rows = rowSchema.array().parse(getDb().prepare(`
    SELECT seq, kind, payload FROM delivery_queue
    WHERE organization_id = ? AND user_id = ? AND error IS NULL
    ORDER BY seq LIMIT ?
  `).all(destination.organizationId, destination.actorUserId, count))
  return rows.map((row) => ({ seq: row.seq, kind: row.kind, payload: z.unknown().parse(JSON.parse(row.payload)) }))
}

export function ackDelivery(destination: DeliveryDestination, lastSeq: number, failed: ReadonlyArray<{ seq: number; error: string }>): number {
  let acked = 0
  withTx(() => {
    const mark = getDb().prepare('UPDATE delivery_queue SET error = ? WHERE seq = ? AND organization_id = ? AND user_id = ?')
    for (const failure of failed) mark.run(failure.error, failure.seq, destination.organizationId, destination.actorUserId)
    acked = Number(getDb().prepare('DELETE FROM delivery_queue WHERE organization_id = ? AND user_id = ? AND seq <= ? AND error IS NULL')
      .run(destination.organizationId, destination.actorUserId, lastSeq).changes)
  })
  if (failed.length > 0) log.warn('delivery_items_refused', { organizationId: destination.organizationId, seqs: failed.map((failure) => failure.seq) })
  return acked
}

export function deliveryDestinations(): DeliveryDestination[] {
  const rows = destinationRowSchema.array().parse(getDb().prepare('SELECT DISTINCT organization_id, user_id FROM delivery_queue WHERE error IS NULL').all())
  return rows.map((row) => ({ organizationId: row.organization_id, actorUserId: row.user_id }))
}

export function dropQueuedFor(destination: DeliveryDestination): number {
  return Number(getDb().prepare('DELETE FROM delivery_queue WHERE organization_id = ? AND user_id = ?').run(destination.organizationId, destination.actorUserId).changes)
}

export function deliveryBacklog(): Array<{ organizationId: string; pending: number; failed: number }> {
  const rows = z.array(z.object({ organization_id: z.string(), pending: z.number(), failed: z.number() })).parse(getDb().prepare(`
    SELECT organization_id, SUM(CASE WHEN error IS NULL THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN error IS NULL THEN 0 ELSE 1 END) AS failed
    FROM delivery_queue WHERE organization_id NOT LIKE 'person:%' GROUP BY organization_id ORDER BY organization_id
  `).all())
  return rows.map((row) => ({ organizationId: row.organization_id, pending: row.pending, failed: row.failed }))
}

const unsupportedKinds = new Map<string, Set<DeliveryKind>>()

export function markKindUnsupported(organizationId: string, kind: DeliveryKind): number {
  const kinds = unsupportedKinds.get(organizationId) ?? new Set<DeliveryKind>()
  kinds.add(kind)
  unsupportedKinds.set(organizationId, kinds)
  const dropped = Number(getDb().prepare('DELETE FROM delivery_queue WHERE organization_id = ? AND kind = ?').run(organizationId, kind).changes)
  log.warn('delivery_kind_unsupported', { organizationId, kind, dropped })
  return dropped
}

export function kindSupported(organizationId: string, kind: DeliveryKind): boolean {
  return !unsupportedKinds.get(organizationId)?.has(kind)
}

export function retryUnsupportedKinds(): void {
  unsupportedKinds.clear()
}
