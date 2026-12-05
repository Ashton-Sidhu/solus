import type { AccountState } from '@solus/contracts/account-types'
import type { LocalClient } from '@solus/server/transport/local-client'
import { createLogger } from '@solus/server/logger'
import type { AccountSession } from './account-session'
import { issueEnrollmentTicket } from './uplink-client'

const log = createLogger('main', 'local-host-client')

export function presentAccountToLocalHost(
  session: Pick<AccountSession, 'current' | 'onChange' | 'accessToken' | 'cloudOrigin' | 'cloudRequest'>,
  host: LocalClient,
): () => void {
  let isSignedIn: boolean | null = null
  const register = async (): Promise<void> => {
    const ticket = await issueEnrollmentTicket(session)
    if (!ticket || !isSignedIn) return
    await host.register({ ticket: ticket.ticket, directoryUrl: ticket.directoryUrl }).catch((error: unknown) => {
      log.warn('local_host_registration_failed', { error: error instanceof Error ? error.message : String(error) })
    })
  }
  const present = async (): Promise<void> => {
    if (!isSignedIn) return
    if (host.needsRegistration()) await register()
    const hostId = host.hostId()
    if (!isSignedIn) return
    if (!hostId) {
      log.info('local_host_present_skipped', { reason: 'not-registered' })
      return
    }
    const token = await session.accessToken({ kind: 'host', hostId })
    if (!isSignedIn) return
    if (!token) {
      log.info('local_host_present_skipped', { reason: 'no-token', state: session.current().kind })
      return
    }
    await host.presentToken(token)
  }
  let presentedIdentity: string | null = null
  const follow = (state: AccountState): void => {
    if (state.kind === 'signed-in') {
      const { sub, name, email } = state.identity
      const owner = { userId: sub, email, ...(name ? { name } : {}) }
      const key = JSON.stringify(owner)
      if (key !== presentedIdentity) {
        presentedIdentity = key
        host.presentIdentity(owner)
      }
    }
    if ((state.kind === 'signed-in') === isSignedIn) return
    isSignedIn = state.kind === 'signed-in'
    if (isSignedIn) {
      void present()
      return
    }
    host.signedOut()
    presentedIdentity = null
    host.presentIdentity(null)
  }
  const stopAsking = host.onTokenWanted(present)
  const stopFollowing = session.onChange(follow)
  follow(session.current())
  return () => {
    stopAsking()
    stopFollowing()
  }
}
