import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/database'
import { createLogger } from '../logger'
import { connectionCredentials } from '../connection-credentials/connection-credentials'
import { account } from './account'
import { currentHostUser, hostUserKey } from './host-user'

const log = createLogger('main', 'host-user')


const connectionRowSchema = z.object({ integration_id: z.string() })

async function connectedIntegrations(db: Db, userKey: string): Promise<string[]> {
  return connectionRowSchema.array().parse(await db.all(sql`SELECT integration_id FROM integration_connection WHERE user_id = ${userKey}`))
    .map((row) => row.integration_id)
}

export function followHostAccountLinks(db: Db): () => void {
  let following: Promise<void> = Promise.resolve()
  return account.onChanged((next, previous) => {
    const accountId = next.kind === 'signed-in' ? next.accountId : null
    if ((previous && accountId === (previous.kind === 'signed-in' ? previous.accountId : null)) || !currentHostUser()) return
    const key = hostUserKey()
    const work = accountId ? () => linked(key) : previous ? () => unlink(db, key) : () => dropAccountRows(db, key)
    following = following
      .then(work)
      .catch((error) => log.warn('host_user_link_failed', { error: error instanceof Error ? error.message : String(error) }))
  })
}

async function linked(key: string): Promise<void> {
  log.info('host_user_linked', { userKey: key })
  await connectionCredentials().settleLinked(key)
}

async function dropAccountRows(db: Db, key: string): Promise<void> {
  const fromAccount = connectionRowSchema.array().parse(await db.all(sql`SELECT integration_id FROM integration_connection WHERE user_id = ${key} AND source = 'cloud'`))
    .map((row) => row.integration_id)
  if (fromAccount.length === 0) return
  log.info('host_user_unlinked', { userKey: key })
  await db.run(sql`DELETE FROM integration_connection WHERE user_id = ${key} AND source = 'cloud'`)
  connectionCredentials().forgetPerson(key, fromAccount)
}

async function unlink(db: Db, key: string): Promise<void> {
  log.info('host_user_unlinked', { userKey: key })
  const connected = await connectedIntegrations(db, key)
  await db.run(sql`DELETE FROM integration_connection WHERE user_id = ${key}`)
  connectionCredentials().forgetPerson(key, connected)
}
