import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AccountCipher } from './account/account-store'
import { LocalOwnerToken } from './local-owner-token'

const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000

export function loadLocalHostGraph() {
  return Promise.all([
    import('@solus/server/boot-core'),
    import('@solus/desktop-main/transcription'),
    import('@solus/desktop-main/server/handlers/file-handlers'),
    import('@solus/server/host/policy/mdm-policy'),
    import('@solus/server/admission/auth'),
    import('@solus/server/db'),
    import('@solus/server/db/database'),
    import('@solus/server/transport/server'),
    import('@solus/server/files/file-finder'),
  ])
}

export function embeddedHostConnection(
  port: number,
  userData: string,
  cipher: AccountCipher,
  auth: typeof import('@solus/server/admission/auth'),
  deviceLabel: string,
) {
  rmSync(join(userData, 'local-session-token.json'), { force: true })
  const session = new LocalOwnerToken({
    file: join(userData, 'local-session-token.bin'),
    cipher,
    issue: () => auth.issueSessionToken(deviceLabel).token,
    accept: (token) => {
      const paired = auth.verifySessionToken(token)
      if (paired?.deviceLabel !== deviceLabel) return null
      if (Date.now() - paired.lastSeenAt <= REFRESH_AFTER_MS) return token
      return auth.refreshSessionToken(token) ?? token
    },
  })
  return async () => ({ port, token: await session.current(), hostId: auth.getHostId() })
}
