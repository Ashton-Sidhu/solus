import { z } from 'zod'
import { getDb, withTx } from '../../db'

export interface RunSessionRecord {
  sessionId: string
  installationId: string | null
  serviceName: string | null
  ownerKey: string | null
  externalId: string | null
  instructions: string | null
  checkouts: ReadonlyMap<string, string>
  repositories: readonly string[]
}

export interface ServiceSessionRecord extends RunSessionRecord {
  installationId: string
  serviceName: string
}

const runSessionRowSchema = z.object({
  session_id: z.string(),
  installation_id: z.string().nullable(),
  service_name: z.string().nullable(),
  owner_key: z.string().nullable(),
  external_id: z.string().nullable(),
  instructions: z.string().nullable(),
  checkouts: z.string(),
  repositories: z.string(),
}).transform((row): RunSessionRecord => ({
  sessionId: row.session_id,
  installationId: row.installation_id,
  serviceName: row.service_name,
  ownerKey: row.owner_key,
  externalId: row.external_id,
  instructions: row.instructions,
  checkouts: new Map(Object.entries(z.record(z.string(), z.string()).parse(JSON.parse(row.checkouts)))),
  repositories: z.array(z.string()).parse(JSON.parse(row.repositories)),
}))

const serviceSessionRowSchema = runSessionRowSchema.transform((session, context): ServiceSessionRecord => {
  const { installationId, serviceName } = session
  if (installationId === null || serviceName === null) {
    context.addIssue({ code: 'custom', message: 'The session has no service.' })
    return z.NEVER
  }
  return { ...session, installationId, serviceName }
})

const SESSION_COLUMNS = 'session_id, installation_id, service_name, owner_key, external_id, instructions, checkouts, repositories'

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
    INSERT INTO service_session (${SESSION_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET service_name = excluded.service_name, instructions = excluded.instructions, checkouts = excluded.checkouts, repositories = excluded.repositories
  `).run(
    session.sessionId, session.installationId, session.serviceName, session.ownerKey, session.externalId, session.instructions,
    JSON.stringify(Object.fromEntries(session.checkouts)), JSON.stringify(session.repositories),
  )
}
