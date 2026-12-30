import { join } from 'node:path'
import { z } from 'zod'
import { type IntegrationConnection, type IntegrationConnectionStatus } from '@solus/contracts/integration-types'
import { oauthClientSchema, type OAuthClient } from '@solus/contracts/integrations/oauth-protocol'
import { getDb } from '../db'
import { createLogger } from '../logger'
import { dataDir } from '../platform/paths'
import { secretStore } from '../platform/secrets'
import { EncryptionUnavailableError } from '../connection-credentials/connection-credentials'


const log = createLogger('integrations', 'connection-store.ts')

const connectionInfoSchema = z.object({
  displayName: z.string().optional(),
  email: z.string().optional(),
  avatarUrl: z.string().optional(),
})
type ConnectionInfo = z.infer<typeof connectionInfoSchema>

const connectionRowSchema = z.object({
  integration_id: z.string(),
  user_id: z.string(),
  status: z.enum(['connected', 'needs-sign-in', 'error', 'cloud-unreachable', 'needs-solus-sign-in']),
  source: z.enum(['host', 'cloud']),
  label: z.string().nullable(),
  info: z.string().nullable(),
  error: z.string().nullable(),
  updated_at: z.string(),
})
type ConnectionRow = z.infer<typeof connectionRowSchema>

const COLUMNS = 'integration_id, user_id, status, source, label, info, error, updated_at'

export interface ConnectionWrite {
  status: IntegrationConnectionStatus
  source?: IntegrationConnection['source']
  label?: string | null
  info?: ConnectionInfo | null
  error?: string | null
}

function connectionFromRow(row: ConnectionRow): IntegrationConnection {
  const info = row.info ? connectionInfoSchema.safeParse(JSON.parse(row.info)) : null
  return {
    integrationId: row.integration_id,
    status: row.status,
    source: row.source,
    label: row.label,
    info: info?.success ? info.data : null,
    error: row.error,
    updatedAt: row.updated_at,
  }
}

export class IntegrationConnectionStore {
  hostOAuthConnections(): { integrationId: string; personKey: string }[] {
    const rows = getDb().prepare(`
      SELECT integration_id, user_id FROM integration_connection
      JOIN integration ON integration.id = integration_id
      WHERE source = 'host' AND user_id IS NOT NULL AND status IN ('connected', 'error')
        AND json_extract(integration.auth, '$.kind') = 'oauth'
    `).all()
    return connectionRowSchema.pick({ integration_id: true, user_id: true }).array().parse(rows)
      .map((row) => ({ integrationId: row.integration_id, personKey: row.user_id }))
  }

  list(personKey: string): IntegrationConnection[] {
    const rows = getDb().prepare(`SELECT ${COLUMNS} FROM integration_connection WHERE user_id = ? ORDER BY integration_id`).all(personKey)
    return connectionRowSchema.array().parse(rows).map(connectionFromRow)
  }

  get(integrationId: string, personKey: string): IntegrationConnection | null {
    const row = getDb().prepare(`SELECT ${COLUMNS} FROM integration_connection WHERE integration_id = ? AND user_id = ?`).get(integrationId, personKey)
    return row ? connectionFromRow(connectionRowSchema.parse(row)) : null
  }

  upsert(integrationId: string, personKey: string, write: ConnectionWrite): IntegrationConnection {
    const existing = this.get(integrationId, personKey)
    const source = write.source ?? existing?.source ?? 'host'
    const label = write.label === undefined ? existing?.label ?? null : write.label
    const info = write.info === undefined ? existing?.info ?? null : write.info
    const error = write.error === undefined ? existing?.error ?? null : write.error
    getDb().prepare(`
      INSERT INTO integration_connection (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (integration_id, user_id) DO UPDATE SET status = excluded.status, source = excluded.source, label = excluded.label,
        info = excluded.info, error = excluded.error, updated_at = excluded.updated_at
    `).run(integrationId, personKey, write.status, source, label, info ? JSON.stringify(info) : null, error, new Date().toISOString())
    const saved = this.get(integrationId, personKey)
    if (!saved) throw new Error('The connection could not be saved.')
    return saved
  }

  remove(integrationId: string, personKey: string): boolean {
    return Number(getDb().prepare('DELETE FROM integration_connection WHERE integration_id = ? AND user_id = ?').run(integrationId, personKey).changes) > 0
  }

  peopleOf(integrationId: string): string[] {
    return z.object({ user_id: z.string() }).array()
      .parse(getDb().prepare('SELECT user_id FROM integration_connection WHERE integration_id = ?').all(integrationId))
      .map((row) => row.user_id)
  }

  removeAllFor(integrationId: string): string[] {
    const people = this.peopleOf(integrationId)
    getDb().prepare('DELETE FROM integration_connection WHERE integration_id = ?').run(integrationId)
    return people
  }
}


export interface IntegrationClients {
  client(integrationId: string, issuer: string): OAuthClient | null
  saveClient(integrationId: string, issuer: string, client: OAuthClient): void
  removeClient(integrationId: string): void
}

function clientKey(integrationId: string, issuer: string): string {
  return `integration-client-${integrationId}-${Buffer.from(issuer).toString('base64url')}`
}

function issuerKey(integrationId: string): string { return `integration-client-issuer-${integrationId}` }

function load<T>(key: string, schema: z.ZodType<T>): T | null {
  return secretStore().loadJson(key, join(dataDir(), `${key}.bin`), schema)
}

function save<T>(key: string, value: T): void {
  const store = secretStore()
  if (!store.canSave()) throw new EncryptionUnavailableError()
  store.saveJson(key, join(dataDir(), `${key}.bin`), value)
}

function remove(key: string): void {
  try {
    secretStore().remove(key, join(dataDir(), `${key}.bin`))
  } catch (error) {
    log.warn('integration_secret_remove_failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export const hostIntegrationClients: IntegrationClients = {
  // A failed read throws. As "no client" it would register another one over this one, or renew a sign-in without its secret, which ends it.
  client: (integrationId, issuer) => {
    const key = clientKey(integrationId, issuer)
    return secretStore().loadJsonToChange(key, join(dataDir(), `${key}.bin`), oauthClientSchema)
  },
  saveClient: (integrationId, issuer, client) => {
    const previous = load(issuerKey(integrationId), z.string())
    if (previous && previous !== issuer) remove(clientKey(integrationId, previous))
    save(clientKey(integrationId, issuer), client)
    save(issuerKey(integrationId), issuer)
  },
  removeClient: (integrationId) => {
    const issuer = load(issuerKey(integrationId), z.string())
    if (issuer) remove(clientKey(integrationId, issuer))
    remove(issuerKey(integrationId))
  },
}
