import type { TokenVerdict } from '../../admission/access-tokens'
import type { PresentToken } from '../../sync/delegations'
import type { SolusServer } from '../server'

export interface AccountPresence {
  verify: (token: string) => Promise<TokenVerdict>
  present: PresentToken
}

export function registerAuthHandlers(server: SolusServer, presence: AccountPresence | null = null): void {
  server.register('authRenew', async ([{ accessToken }], ctx) => {
    if (!ctx.renewAccess) throw new Error('This connection has no access token to renew.')
    const expiresAt = await ctx.renewAccess(accessToken)
    if (presence) await presence.present(await presence.verify(accessToken), accessToken).catch(() => false)
    return { expiresAt }
  })
  server.register('accountPresent', async ([{ accessToken }]) => {
    if (!presence) return { delegated: false }
    const verdict = await presence.verify(accessToken)
    return { delegated: await presence.present(verdict, accessToken) }
  })
}
