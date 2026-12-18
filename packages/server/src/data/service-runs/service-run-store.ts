import { z } from 'zod'
import { RUN_TRACES_MAX, hostRunSchema, reportedRunStateSchema, type HostRun, type HostRunQuery, type ReportRunStateRequest, type ReportedRunState } from '@solus/contracts/service-runs'
import { getDb, withTx } from '../../db'

export type ServiceRunState = 'offered' | 'accepted' | 'ended'

export interface ServiceRunRecord {
  runId: string
  installationId: string | null
  ownerKey: string | null
  sessionId: string
  state: ServiceRunState
  claim: number
  createdAt: number
  traceIds: string[]
}

export interface RunSessionRecord {
  sessionId: string
  installationId: string | null
  serviceName: string | null
  ownerKey: string | null
  externalId: string | null
  instructions: string | null
  checkouts: ReadonlyMap<string, string>
  repositories: readonly string[]
  createdAt: number
}

export interface ServiceSessionRecord extends RunSessionRecord {
  installationId: string
  serviceName: string
}

const runRowSchema = z.object({
  run_id: z.string(),
  installation_id: z.string().nullable(),
  owner_key: z.string().nullable(),
  session_id: z.string(),
  state: z.enum(['offered', 'accepted', 'ended']),
  claim: z.number(),
  created_at: z.number(),
  trace_ids: z.string(),
}).transform((row): ServiceRunRecord => ({
  runId: row.run_id,
  installationId: row.installation_id,
  ownerKey: row.owner_key,
  sessionId: row.session_id,
  state: row.state,
  claim: row.claim,
  createdAt: row.created_at,
  traceIds: z.array(z.string()).parse(JSON.parse(row.trace_ids)),
}))

const runSessionRowSchema = z.object({
  session_id: z.string(),
  installation_id: z.string().nullable(),
  service_name: z.string().nullable(),
  owner_key: z.string().nullable(),
  external_id: z.string().nullable(),
  instructions: z.string().nullable(),
  checkouts: z.string(),
  repositories: z.string(),
  created_at: z.number(),
}).transform((row): RunSessionRecord => ({
  sessionId: row.session_id,
  installationId: row.installation_id,
  serviceName: row.service_name,
  ownerKey: row.owner_key,
  externalId: row.external_id,
  instructions: row.instructions,
  checkouts: new Map(Object.entries(z.record(z.string(), z.string()).parse(JSON.parse(row.checkouts)))),
  repositories: z.array(z.string()).parse(JSON.parse(row.repositories)),
  createdAt: row.created_at,
}))

const serviceSessionRowSchema = runSessionRowSchema.transform((session, context): ServiceSessionRecord => {
  const { installationId, serviceName } = session
  if (installationId === null || serviceName === null) {
    context.addIssue({ code: 'custom', message: 'The session has no service.' })
    return z.NEVER
  }
  return { ...session, installationId, serviceName }
})

const RUN_COLUMNS = 'run_id, installation_id, owner_key, session_id, state, claim, created_at, trace_ids'
const SESSION_COLUMNS = 'session_id, installation_id, service_name, owner_key, external_id, instructions, checkouts, repositories, created_at'

export function readServiceRun(runId: string): ServiceRunRecord | null {
  return runRowSchema.nullish().parse(getDb().prepare(`SELECT ${RUN_COLUMNS} FROM service_run WHERE run_id = ?`).get(runId)) ?? null
}

export function listServiceRuns(state: ServiceRunState): ServiceRunRecord[] {
  return z.array(runRowSchema).parse(getDb().prepare(`SELECT ${RUN_COLUMNS} FROM service_run WHERE state = ? ORDER BY created_at, run_id`).all(state))
}

export function putServiceRun(run: ServiceRunRecord): void {
  getDb().prepare(`
    INSERT INTO service_run (${RUN_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET state = excluded.state, claim = excluded.claim, report = NULL, report_version = 0
  `).run(run.runId, run.installationId, run.ownerKey, run.sessionId, run.state, run.claim, run.createdAt, JSON.stringify(run.traceIds))
}

export interface PersonRunKey {
  ownerKey: string
  idempotencyKey: string
  requestHash: string
}

export function putPersonRun({ ownerKey, idempotencyKey, requestHash }: PersonRunKey, record: HostRun): void {
  getDb().prepare(`INSERT INTO service_run (${RUN_COLUMNS}, run, idempotency_key, request_hash) VALUES (?, NULL, ?, ?, 'accepted', 0, ?, '[]', ?, ?, ?)`)
    .run(record.id, ownerKey, record.session.id, Date.parse(record.createdAt), JSON.stringify(record), idempotencyKey, requestHash)
}

const keyedRunRowSchema = z.object({ run: z.string(), request_hash: z.string() })
  .transform((row) => ({ run: hostRunSchema.parse(JSON.parse(row.run)), requestHash: row.request_hash }))

export function readPersonRunOfKey(ownerKey: string, idempotencyKey: string): { run: HostRun; requestHash: string } | null {
  const row = getDb().prepare('SELECT run, request_hash FROM service_run WHERE owner_key = ? AND idempotency_key = ? AND run IS NOT NULL').get(ownerKey, idempotencyKey)
  return keyedRunRowSchema.nullish().parse(row) ?? null
}

export function savePersonRun(record: HostRun): void {
  getDb().prepare('UPDATE service_run SET run = ? WHERE run_id = ? AND owner_key IS NOT NULL').run(JSON.stringify(record), record.id)
}

const personRunRowSchema = z.object({ run: z.string() }).transform((row) => hostRunSchema.parse(JSON.parse(row.run)))

export function readPersonRun(runId: string, ownerKey?: string): HostRun | null {
  const row = getDb().prepare('SELECT run FROM service_run WHERE run_id = ? AND owner_key = coalesce(?, owner_key) AND run IS NOT NULL').get(runId, ownerKey ?? null)
  return personRunRowSchema.nullish().parse(row) ?? null
}

export function listPersonRuns(ownerKey: string, { sessionId, externalId, status }: Omit<HostRunQuery, 'limit' | 'cursor'>, after: { time: number; id: string } | undefined, count: number): HostRun[] {
  const rows = getDb().prepare(`
    SELECT run FROM service_run
    WHERE owner_key = ? AND run IS NOT NULL
      AND (? IS NULL OR session_id = ?)
      AND (? IS NULL OR json_extract(run, '$.session.externalId') = ?)
      AND (? IS NULL OR json_extract(run, '$.status') = ?)
      AND (? IS NULL OR (created_at, run_id) < (?, ?))
    ORDER BY created_at DESC, run_id DESC
    LIMIT ?
  `).all(ownerKey, sessionId ?? null, sessionId ?? null, externalId ?? null, externalId ?? null, status ?? null, status ?? null, after?.time ?? null, after?.time ?? null, after?.id ?? null, count)
  return z.array(personRunRowSchema).parse(rows)
}

export function countOpenPersonRuns(ownerKey: string): number {
  const row = z.object({ open: z.number() }).parse(getDb().prepare("SELECT count(*) AS open FROM service_run WHERE owner_key = ? AND state != 'ended'").get(ownerKey))
  return row.open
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
  return serviceSessionRowSchema.nullish().parse(getDb().prepare(`SELECT ${SESSION_COLUMNS} FROM service_session WHERE session_id = ? AND installation_id IS NOT NULL`).get(sessionId)) ?? null
}

export function readRunSession(sessionId: string): RunSessionRecord | null {
  return runSessionRowSchema.nullish().parse(getDb().prepare(`SELECT ${SESSION_COLUMNS} FROM service_session WHERE session_id = ?`).get(sessionId)) ?? null
}

export function readPersonRunSession(ownerKey: string, externalId: string): RunSessionRecord | null {
  return runSessionRowSchema.nullish().parse(getDb().prepare(`SELECT ${SESSION_COLUMNS} FROM service_session WHERE owner_key = ? AND external_id = ?`).get(ownerKey, externalId)) ?? null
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

export function putRunSession(session: RunSessionRecord): void {
  getDb().prepare(`
    INSERT INTO service_session (${SESSION_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET service_name = excluded.service_name, instructions = excluded.instructions, checkouts = excluded.checkouts, repositories = excluded.repositories
  `).run(
    session.sessionId, session.installationId, session.serviceName, session.ownerKey, session.externalId, session.instructions,
    JSON.stringify(Object.fromEntries(session.checkouts)), JSON.stringify(session.repositories), session.createdAt,
  )
}
