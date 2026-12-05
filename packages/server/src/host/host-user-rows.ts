import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { HostOwnerIdentity } from '@solus/contracts/uplink'
import type { Db } from '../db/database'
import { createLogger } from '../logger'
import { connectionCredentials } from '../connection-credentials/connection-credentials'
import { currentHostUser, hostUserKey, useHostUser } from './host-user'
import { setHostUserSettings, type HostUserSettings } from './settings'

const log = createLogger('main', 'host-user')


const connectionRowSchema = z.object({ integration_id: z.string() })

async function connectedIntegrations(db: Db, userKey: string): Promise<string[]> {
  return connectionRowSchema.array().parse(await db.all(sql`SELECT integration_id FROM integration_connection WHERE user_id = ${userKey}`))
    .map((row) => row.integration_id)
}

let following: Promise<void> = Promise.resolve()

export function followHostAccount(db: Db, owner: HostOwnerIdentity | null): Promise<void> {
  following = following
    .then(() => followAccount(db, owner))
    .catch((error) => log.warn('host_user_link_failed', { error: error instanceof Error ? error.message : String(error) }))
  return following
}

async function followAccount(db: Db, owner: HostOwnerIdentity | null): Promise<void> {
  const current = currentHostUser()
  if (!current) return
  const next: HostUserSettings = { localId: current.localId }
  if (owner) {
    next.account = { accountId: owner.userId }
    if (owner.name) next.account.displayName = owner.name
    if (owner.email) next.account.email = owner.email
  }
  if (JSON.stringify(next.account) === JSON.stringify(current.account)) return
  const key = hostUserKey()
  setHostUserSettings(next)
  useHostUser(next)
  log.info(owner ? 'host_user_linked' : 'host_user_unlinked', { userKey: key })
  if (owner) {
    await connectionCredentials().settleLinked(key)
    return
  }
  const connected = await connectedIntegrations(db, key)
  await db.run(sql`DELETE FROM integration_connection WHERE user_id = ${key}`)
  connectionCredentials().forgetPerson(key, connected)
}
