import type { AccountState } from '@solus/contracts/account-types'
import type { LocalClient } from '@solus/server/transport/local-client'
import { createLogger } from '@solus/server/logger'
import type { AccountSession } from './account-session'

const log = createLogger('main', 'local-host-client')

export function presentAccountToLocalHost(
  session: Pick<AccountSession, 'current' | 'onChange' | 'accessToken' | 'cloudOrigin' | 'cloud'>,
  host: LocalClient,
): () => void {
  let isSignedIn: boolean | null = null
  const register = async (): Promise<void> => {
    const issued = await session.cloud().createEnrollmentTicket({ body: {} })
    if (issued.kind !== 'ok' || !isSignedIn) return
    await host.register({ ticket: issued.value.ticket, directoryUrl: session.cloudOrigin }).catch((cause: unknown) => {
      log.warn('local_host_registration_failed', { error: cause instanceof Error ? cause.message : String(cause) })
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
  const follow = (state: AccountState): void => {
    if ((state.kind === 'signed-in') === isSignedIn) return
    isSignedIn = state.kind === 'signed-in'
    if (isSignedIn) {
      void present()
      return
    }
    host.signedOut()
  }
  const stopAsking = host.onTokenWanted(present)
  const stopFollowing = session.onChange(follow)
  follow(session.current())
  return () => {
    stopAsking()
    stopFollowing()
  }
}
