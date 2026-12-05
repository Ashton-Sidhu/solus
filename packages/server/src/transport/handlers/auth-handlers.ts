import type { TokenVerdict } from '../../admission/access-tokens'
import type { Principal } from '../../admission/principal'
import { delegateFromPresentedToken, type DelegationScope } from '../../sync/delegations'
import type { SolusServer } from '../server'

export interface AccountPresence {
  verify: (token: string) => Promise<TokenVerdict>
  establish: (subjectToken: string, scope: DelegationScope) => Promise<void>
}

const organizationOf = (principal: Principal): string | undefined => principal.kind === 'org-member' ? principal.organizationId : undefined

export function registerAuthHandlers(server: SolusServer, presence: AccountPresence | null = null): void {
  server.register('authRenew', async ([{ accessToken }], ctx) => {
    if (!ctx.renewAccess) throw new Error('This connection has no access token to renew.')
    const expiresAt = await ctx.renewAccess(accessToken)
    if (presence) await delegateFromPresentedToken(await presence.verify(accessToken), accessToken, [organizationOf(ctx.principal)], presence.establish).catch(() => false)
    return { expiresAt }
  })
  server.register('accountPresent', async ([{ accessToken, organizationId }]) => {
    if (!presence) return { delegated: false }
    const verdict = await presence.verify(accessToken)
    return { delegated: await delegateFromPresentedToken(verdict, accessToken, [organizationId], presence.establish) }
  })
}
