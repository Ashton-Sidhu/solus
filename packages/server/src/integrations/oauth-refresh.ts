import type { OAuthToken } from '@solus/contracts/integrations/oauth-protocol'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import type { Integration } from '@solus/contracts/integration-types'
import { ANY_ORGANIZATION } from '../admission/principal'
import type { IntegrationOAuthDeps } from './oauth'
import { createLogger } from '../logger'

const log = createLogger('integrations', 'oauth-refresh.ts')
const REFRESH_AHEAD_MS = 5 * 60_000
const MIN_DELAY_MS = 60_000
const MAX_DELAY_MS = 2_147_483_647

interface ScheduledRefresh {
  expiresAt: number
  timer: ReturnType<typeof setTimeout>
}

export class OAuthRefreshSchedule {
  private readonly scheduled = new Map<string, ScheduledRefresh>()
  private closed = false

  constructor(
    private readonly now: () => number,
    private readonly deps: Pick<IntegrationOAuthDeps, 'connections' | 'integrations' | 'credentials'>,
    private readonly refresh: (integrationId: string, personKey: string, token: OAuthToken) => Promise<OAuthToken | null>,
  ) {}

  resume(): void {
    if (this.closed) return
    for (const { integrationId, personKey } of this.deps.connections.hostOAuthConnections()) {
      try {
        this.schedule(integrationId, personKey, this.hostGrant(integrationId, personKey))
      } catch {
        log.warn('integration_token_restore_failed', { integrationId, personKey })
      }
    }
  }

  hostGrant(integrationId: string, personKey: string, expected?: Integration): OAuthToken | null {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration?.auth.kind !== 'oauth' || new IntegrationSignIn(integration).usesSolusGithub) return null
    if (expected?.auth.kind === 'oauth' && (expected.url !== integration.url || expected.auth.discover !== integration.auth.discover || expected.auth.clientId !== integration.auth.clientId)) return null
    const connection = this.deps.connections.get(integrationId, personKey)
    if (connection?.source !== 'host' || (connection.status !== 'connected' && connection.status !== 'error')) return null
    return this.deps.credentials.readHostMcp(integrationId, personKey)
  }

  schedule(integrationId: string, personKey: string, token: OAuthToken | null): void {
    if (this.closed) return
    const key = `${integrationId}\u0000${personKey}`
    const expiresAt = token?.refreshToken ? token.expiresAt : undefined
    if (this.scheduled.get(key)?.expiresAt === expiresAt) return
    this.cancel(integrationId, personKey)
    if (expiresAt === undefined || !Number.isFinite(expiresAt)) return
    const delay = Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, expiresAt - this.now() - REFRESH_AHEAD_MS))
    const timer = setTimeout(() => {
      if (this.scheduled.get(key)?.timer !== timer) return
      this.scheduled.delete(key)
      void this.wake(integrationId, personKey).catch(() => log.warn('integration_token_wake_failed', { integrationId, personKey }))
    }, delay)
    timer.unref?.()
    this.scheduled.set(key, { expiresAt, timer })
  }

  private async wake(integrationId: string, personKey: string): Promise<void> {
    const token = this.hostGrant(integrationId, personKey)
    if (!token?.refreshToken || token.expiresAt === undefined) return
    if (token.expiresAt - this.now() > REFRESH_AHEAD_MS) {
      this.schedule(integrationId, personKey, token)
      return
    }
    await this.refresh(integrationId, personKey, token)
  }

  cancel(integrationId: string, personKey: string): void {
    const key = `${integrationId}\u0000${personKey}`
    const entry = this.scheduled.get(key)
    if (!entry) return
    clearTimeout(entry.timer)
    this.scheduled.delete(key)
  }

  close(): void {
    this.closed = true
    for (const entry of this.scheduled.values()) clearTimeout(entry.timer)
    this.scheduled.clear()
  }
}
