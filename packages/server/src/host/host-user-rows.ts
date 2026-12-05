import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/database'
import { createLogger } from '../logger'
import { connectionCredentials } from '../connection-credentials/connection-credentials'
import { hostAccount } from './host-account'
import { currentHostUser, hostUserKey } from './host-user'

const log = createLogger('main', 'host-user')


const connectionRowSchema = z.object({ integration_id: z.string() })

async function connectedIntegrations(db: Db, userKey: string): Promise<string[]> {
  return connectionRowSchema.array().parse(await db.all(sql`SELECT integration_id FROM integration_connection WHERE user_id = ${userKey}`))
    .map((row) => row.integration_id)
}

export function followHostAccountLinks(db: Db): () => void {
  let following: Promise<void> = Promise.resolve()
  return hostAccount.onChanged((next, previous) => {
    const accountId = next.kind === 'signed-in' ? next.accountId : null
    if (accountId === (previous.kind === 'signed-in' ? previous.accountId : null) || !currentHostUser()) return
    const key = hostUserKey()
    log.info(accountId ? 'host_user_linked' : 'host_user_unlinked', { userKey: key })
    following = following
      .then(() => accountId ? connectionCredentials().settleLinked(key) : unlink(db, key))
      .catch((error) => log.warn('host_user_link_failed', { error: error instanceof Error ? error.message : String(error) }))
  })
}

async function unlink(db: Db, key: string): Promise<void> {
  const connected = await connectedIntegrations(db, key)
  await db.run(sql`DELETE FROM integration_connection WHERE user_id = ${key}`)
  connectionCredentials().forgetPerson(key, connected)
}
