import { z } from 'zod'
import { RUN_TRACES_MAX, reportedRunStateSchema, type ReportRunStateRequest, type ReportedRunState } from '@solus/contracts/service-runs'
import { getDb, withTx } from '../../db'

export type ServiceRunState = 'offered' | 'accepted' | 'ended'

export interface ServiceRunRecord {
  runId: string
  installationId: string
  sessionId: string
  state: ServiceRunState
  claim: number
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
  created_at: z.number(),
  trace_ids: z.string(),
}).transform((row): ServiceRunRecord => ({
  runId: row.run_id,
  installationId: row.installation_id,
  sessionId: row.session_id,
  state: row.state,
  claim: row.claim,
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

const RUN_COLUMNS = 'run_id, installation_id, session_id, state, claim, created_at, trace_ids'

export function readServiceRun(runId: string): ServiceRunRecord | null {
  return runRowSchema.nullish().parse(getDb().prepare(`SELECT ${RUN_COLUMNS} FROM service_run WHERE run_id = ?`).get(runId)) ?? null
}

export function listServiceRuns(state: ServiceRunState): ServiceRunRecord[] {
  return z.array(runRowSchema).parse(getDb().prepare(`SELECT ${RUN_COLUMNS} FROM service_run WHERE state = ? ORDER BY created_at, run_id`).all(state))
}

export function putServiceRun(run: ServiceRunRecord): void {
  getDb().prepare(`
    INSERT INTO service_run (${RUN_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET state = excluded.state, claim = excluded.claim, report = NULL, report_version = 0
  `).run(run.runId, run.installationId, run.sessionId, run.state, run.claim, run.createdAt, JSON.stringify(run.traceIds))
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
  getDb().prepare('DELETE FROM service_run WHERE run_id = ?').run(runId)
}

export function deleteServiceRunsBefore(createdAt: number): void {
  getDb().prepare("DELETE FROM service_run WHERE state = 'ended' AND created_at < ? AND report IS NULL").run(createdAt)
}

export function saveServiceRunReport(runId: string, state: ReportedRunState): void {
  getDb().prepare('UPDATE service_run SET report_version = report_version + 1, report = ? WHERE run_id = ?').run(JSON.stringify({ at: new Date().toISOString(), state }), runId)
}

const reportRowSchema = z.object({ claim: z.number(), report_version: z.number(), report: z.string(), trace_ids: z.string() })
const savedReportSchema = z.object({ at: z.string(), state: reportedRunStateSchema })

export function readServiceRunReport(runId: string): ReportRunStateRequest | null {
  const row = reportRowSchema.nullish().parse(getDb().prepare('SELECT claim, report_version, report, trace_ids FROM service_run WHERE run_id = ? AND report IS NOT NULL').get(runId))
  if (!row) return null
  const { at, state } = savedReportSchema.parse(JSON.parse(row.report))
  return { claim: row.claim, version: row.report_version, at, state, traceIds: z.array(z.string()).parse(JSON.parse(row.trace_ids)) }
}

export function clearServiceRunReport(runId: string, version: number): void {
  getDb().prepare('UPDATE service_run SET report = NULL WHERE run_id = ? AND report_version = ?').run(runId, version)
}

export function listServiceRunsWithReports(): string[] {
  return z.array(z.object({ run_id: z.string() })).parse(getDb().prepare('SELECT run_id FROM service_run WHERE report IS NOT NULL ORDER BY run_id').all()).map((row) => row.run_id)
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
