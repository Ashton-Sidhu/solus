import { z } from 'zod'
import { RUN_TRACES_MAX, reportedRunEventSchema, type ReportedRunEvent } from '@solus/contracts/service-runs'
import { getDb, withTx } from '../../db'

export type ServiceRunState = 'offered' | 'accepted' | 'ended'

export interface ServiceRunRecord {
  runId: string
  installationId: string
  sessionId: string
  state: ServiceRunState
  claim: number
  nextSequence: number
  createdAt: number
  traceIds: string[]
}

export interface ServiceSessionRecord {
  sessionId: string
  installationId: string
  serviceName: string
  instructions: string | null
  checkouts: ReadonlyMap<string, string>
  repositories: readonly string[]
  createdAt: number
}

const runRowSchema = z.object({
  run_id: z.string(),
  installation_id: z.string(),
  session_id: z.string(),
  state: z.enum(['offered', 'accepted', 'ended']),
  claim: z.number(),
  next_sequence: z.number(),
  created_at: z.number(),
  trace_ids: z.string(),
}).transform((row): ServiceRunRecord => ({
  runId: row.run_id,
  installationId: row.installation_id,
  sessionId: row.session_id,
  state: row.state,
  claim: row.claim,
  nextSequence: row.next_sequence,
  createdAt: row.created_at,
  traceIds: z.array(z.string()).parse(JSON.parse(row.trace_ids)),
}))

const sessionRowSchema = z.object({
  session_id: z.string(),
  installation_id: z.string(),
  service_name: z.string(),
  instructions: z.string().nullable(),
  checkouts: z.string(),
  repositories: z.string(),
  created_at: z.number(),
}).transform((row): ServiceSessionRecord => ({
  sessionId: row.session_id,
  installationId: row.installation_id,
  serviceName: row.service_name,
  instructions: row.instructions,
  checkouts: new Map(Object.entries(z.record(z.string(), z.string()).parse(JSON.parse(row.checkouts)))),
  repositories: z.array(z.string()).parse(JSON.parse(row.repositories)),
  createdAt: row.created_at,
}))

const eventRowSchema = z.object({ data: z.string() })

const RUN_COLUMNS = 'run_id, installation_id, session_id, state, claim, next_sequence, created_at, trace_ids'

export function readServiceRun(runId: string): ServiceRunRecord | null {
  return runRowSchema.nullish().parse(getDb().prepare(`SELECT ${RUN_COLUMNS} FROM service_run WHERE run_id = ?`).get(runId)) ?? null
}

export function listServiceRuns(state: ServiceRunState): ServiceRunRecord[] {
  return z.array(runRowSchema).parse(getDb().prepare(`SELECT ${RUN_COLUMNS} FROM service_run WHERE state = ? ORDER BY created_at, run_id`).all(state))
}

export function putServiceRun(run: ServiceRunRecord): void {
  getDb().prepare(`
    INSERT INTO service_run (${RUN_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET state = excluded.state, claim = excluded.claim, next_sequence = excluded.next_sequence
  `).run(run.runId, run.installationId, run.sessionId, run.state, run.claim, run.nextSequence, run.createdAt, JSON.stringify(run.traceIds))
}

export function setServiceRunState(runId: string, state: Exclude<ServiceRunState, 'offered'>): void {
  getDb().prepare('UPDATE service_run SET state = ? WHERE run_id = ?').run(state, runId)
}

export function addServiceRunTrace(runId: string, traceId: string): void {
  withTx(() => {
    const run = readServiceRun(runId)
    if (!run || run.traceIds.includes(traceId) || run.traceIds.length >= RUN_TRACES_MAX) return
    getDb().prepare('UPDATE service_run SET trace_ids = ? WHERE run_id = ?').run(JSON.stringify([...run.traceIds, traceId]), runId)
  })
}

export function deleteServiceRun(runId: string): void {
  withTx(() => {
    getDb().prepare('DELETE FROM service_run_event WHERE run_id = ?').run(runId)
    getDb().prepare('DELETE FROM service_run WHERE run_id = ?').run(runId)
  })
}

export function deleteServiceRunsBefore(createdAt: number): void {
  getDb().prepare(`
    DELETE FROM service_run WHERE state = 'ended' AND created_at < ?
      AND NOT EXISTS (SELECT 1 FROM service_run_event WHERE service_run_event.run_id = service_run.run_id)
  `).run(createdAt)
}

export type UnnumberedRunEvent = ReportedRunEvent extends infer Event ? Event extends ReportedRunEvent ? Omit<Event, 'sequence'> : never : never

export function addServiceRunEvent(runId: string, event: UnnumberedRunEvent): void {
  withTx(() => {
    const db = getDb()
    const run = readServiceRun(runId)
    if (!run) return
    db.prepare('INSERT INTO service_run_event (run_id, sequence, data) VALUES (?, ?, ?)').run(runId, run.nextSequence, JSON.stringify({ ...event, sequence: run.nextSequence }))
    db.prepare('UPDATE service_run SET next_sequence = next_sequence + 1 WHERE run_id = ?').run(runId)
  })
}

export function listServiceRunEvents(runId: string, limit: number): ReportedRunEvent[] {
  return z.array(eventRowSchema).parse(getDb().prepare('SELECT data FROM service_run_event WHERE run_id = ? ORDER BY sequence LIMIT ?').all(runId, limit))
    .map((row) => reportedRunEventSchema.parse(JSON.parse(row.data)))
}

export function deleteServiceRunEvents(runId: string, through: number): void {
  getDb().prepare('DELETE FROM service_run_event WHERE run_id = ? AND sequence <= ?').run(runId, through)
}

export function listServiceRunsWithEvents(): string[] {
  return z.array(z.object({ run_id: z.string() })).parse(getDb().prepare('SELECT DISTINCT run_id FROM service_run_event ORDER BY run_id').all()).map((row) => row.run_id)
}

export function readServiceSession(sessionId: string): ServiceSessionRecord | null {
  return sessionRowSchema.nullish().parse(getDb().prepare('SELECT session_id, installation_id, service_name, instructions, checkouts, repositories, created_at FROM service_session WHERE session_id = ?').get(sessionId)) ?? null
}

const personTurnsSchema = z.record(z.string(), z.number())
const personTurnsRowSchema = z.object({ person_turns: z.string() })

export function markPersonTurn(sessionId: string, personKey: string, at: number): void {
  withTx(() => {
    const row = personTurnsRowSchema.nullish().parse(getDb().prepare('SELECT person_turns FROM service_session WHERE session_id = ?').get(sessionId))
    if (!row) return
    const turns = { ...personTurnsSchema.parse(JSON.parse(row.person_turns)), [personKey]: at }
    getDb().prepare('UPDATE service_session SET person_turns = ? WHERE session_id = ?').run(JSON.stringify(turns), sessionId)
  })
}

export function personTurnsInServiceSessions(): { personKey: string; at: number }[] {
  return personTurnsRowSchema.array().parse(getDb().prepare('SELECT person_turns FROM service_session').all())
    .flatMap((row) => Object.entries(personTurnsSchema.parse(JSON.parse(row.person_turns))).map(([personKey, at]) => ({ personKey, at })))
}

export function putServiceSession(session: ServiceSessionRecord): void {
  getDb().prepare(`
    INSERT INTO service_session (session_id, installation_id, service_name, instructions, checkouts, repositories, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET service_name = excluded.service_name, instructions = excluded.instructions, checkouts = excluded.checkouts, repositories = excluded.repositories
  `).run(session.sessionId, session.installationId, session.serviceName, session.instructions, JSON.stringify(Object.fromEntries(session.checkouts)), JSON.stringify(session.repositories), session.createdAt)
}
