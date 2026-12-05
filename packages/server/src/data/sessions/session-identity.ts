import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { RecordPublication } from '@solus/contracts/types'
import { getDatabase, type Db } from '../../db/database'
import { LOCAL_ORGANIZATION_ID } from '../../admission/principal'
import { cloudOrganizationId } from '../../host/machine-kind'
import { hostUserKey } from '../../host/host-user'
import { session } from './schema'


export interface SessionHome {
  ownerKey: string
  organizationId: string
}

export interface SessionIdentity extends SessionHome {
  publication: RecordPublication
  admittedAt: number | null
  startedAt: number | null
}

const identityRowSchema = z.object({
  created_by: z.string(),
  organization_id: z.string(),
  publication: z.enum(['local', 'published']).catch('local'),
  admitted_at: z.number().nullable(),
  started_at: z.number().nullable(),
})

export function machineOrganizationId(): string {
  return cloudOrganizationId() ?? LOCAL_ORGANIZATION_ID
}

export function machineSessionHome(): SessionHome {
  return { ownerKey: hostUserKey(), organizationId: machineOrganizationId() }
}

export async function sessionIdentityOf(sessionId: string, db: Db = getDatabase()): Promise<SessionIdentity | null> {
  const row = identityRowSchema.nullish().parse(await db.get(sql`
    SELECT created_by, organization_id, publication, admitted_at, started_at FROM ${session} WHERE session_id = ${sessionId}
  `))
  return row ? { ownerKey: row.created_by, organizationId: row.organization_id, publication: row.publication, admittedAt: row.admitted_at, startedAt: row.started_at } : null
}

export interface SessionBirthOptions {
  published?: boolean
  admittedAt?: number
  admittedHostId?: string
}

export async function claimSessionOwner(sessionId: string, home: SessionHome, options: SessionBirthOptions = {}, db: Db = getDatabase()): Promise<boolean> {
  const now = Date.now()
  const result = await db.run(sql`
    INSERT INTO ${session} (session_id, organization_id, created_by, publication, admitted_host_id, admitted_at, created_at)
    VALUES (${sessionId}, ${home.organizationId}, ${home.ownerKey}, ${options.published ? 'published' : 'local'}, ${options.admittedHostId ?? null}, ${options.admittedAt ?? null}, ${now})
    ON CONFLICT (session_id) DO NOTHING
  `)
  return result.changes > 0
}

export async function ensureSessionRow(sessionId: string, db: Db = getDatabase()): Promise<void> {
  await claimSessionOwner(sessionId, machineSessionHome(), {}, db)
}

export interface SessionAdmission {
  organizationId: string
  admissionId: string
  hostId: string
  ownerKey: string
  createdAt: number
}

export class SessionAdmissionConflict extends Error {
  constructor() {
    super('This session was admitted for another person or host.')
    this.name = 'SessionAdmissionConflict'
  }
}

const admissionRowSchema = z.object({
  created_by: z.string(),
  admitted_host_id: z.string().nullable(),
  admitted_at: z.number().nullable(),
})

export async function readSessionAdmission(organizationId: string, admissionId: string): Promise<SessionAdmission | null> {
  const row = admissionRowSchema.nullish().parse(await getDatabase().get(sql`
    SELECT created_by, admitted_host_id, admitted_at FROM ${session}
    WHERE organization_id = ${organizationId} AND session_id = ${admissionId} AND admitted_at IS NOT NULL
  `))
  if (!row || row.admitted_host_id === null || row.admitted_at === null) return null
  return { organizationId, admissionId, hostId: row.admitted_host_id, ownerKey: row.created_by, createdAt: row.admitted_at }
}

export async function admitSession(admission: Omit<SessionAdmission, 'createdAt'>): Promise<SessionAdmission> {
  const now = Date.now()
  await getDatabase().run(sql`
    INSERT INTO ${session} (session_id, organization_id, created_by, publication, admitted_host_id, admitted_at, created_at)
    VALUES (${admission.admissionId}, ${admission.organizationId}, ${admission.ownerKey}, 'published', ${admission.hostId}, ${now}, ${now})
    ON CONFLICT (session_id) DO UPDATE SET
      admitted_at = COALESCE(session_records.admitted_at, excluded.admitted_at),
      admitted_host_id = COALESCE(session_records.admitted_host_id, excluded.admitted_host_id)
    WHERE session_records.created_by = excluded.created_by
  `)
  const row = admissionRowSchema.nullish().parse(await getDatabase().get(sql`
    SELECT created_by, admitted_host_id, admitted_at FROM ${session}
    WHERE organization_id = ${admission.organizationId} AND session_id = ${admission.admissionId}
  `))
  if (!row) throw new Error('The session admission was not stored.')
  if (row.created_by !== admission.ownerKey || row.admitted_host_id !== admission.hostId) throw new SessionAdmissionConflict()
  if (row.admitted_at === null) throw new Error('The session admission was not stored.')
  return { ...admission, createdAt: row.admitted_at }
}
