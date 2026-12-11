import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { z } from 'zod'
import {
  hostOrganizationsResponseSchema,
  type HostOrganization,
  type HostOwnerIdentity,
  type HostRegistration,
  type MachineKind,
} from '@solus/contracts/uplink'
import { cloudApi, failureError } from '@solus/client-core/sdk/cloud-api'
import { httpClient } from '@solus/client-core/http-request'
import { createLogger } from '../logger'
import type { FetchLike } from '../admission/access-tokens'
import { HostCredentialError, type HostCredential } from './host-credential'

const log = createLogger('main', 'host-organizations')


export interface HostStanding {
  hostId: string
  kind: MachineKind
  owner: HostOwnerIdentity | null
  organizations: HostOrganization[]
  pausedWebhookIds?: string[]
  hostOwnerOrganizationId: string | null
  sessionCloudSync?: boolean
  refreshedAt: number
}

const cachedStandingSchema = z.object({
  standing: hostOrganizationsResponseSchema.extend({ refreshedAt: z.number() }),
})

export interface HostOrganizationsDeps {
  registration: () => HostRegistration | null
  credential: () => Pick<HostCredential, 'hostAccessToken'> | null
  onRegistrationRefused?: () => void
  fetchImpl?: FetchLike
  now?: () => number
  cachePath?: string
}

function refusedAsNull(error: Error): null {
  if (error instanceof HostCredentialError && error.code === 'refused') return null
  throw error
}

const FRESH_MS = 5 * 60_000
const RETRY_MS = 30_000
const REQUEST_TIMEOUT_MS = 15_000

export class HostOrganizations {
  private standing: HostStanding | null = null
  private nextReadAt = 0
  private inFlight: Promise<void> | null = null
  private stopped = false
  private readonly listeners = new Set<(standing: HostStanding | null) => void>()
  private readonly refreshedListeners = new Set<() => void>()

  constructor(private readonly deps: HostOrganizationsDeps) {
    this.loadCache()
  }

  current(): HostStanding | null {
    return this.standing
  }

  organizations(): HostOrganization[] {
    return this.standing?.organizations ?? []
  }

  organization(organizationId: string): HostOrganization | null {
    return this.organizations().find((entry) => entry.organizationId === organizationId) ?? null
  }

  isWebhookPausedByAdmin(webhookId: string): boolean {
    return this.pausedWebhookIds().includes(webhookId)
  }

  pausedWebhookIds(): string[] {
    return this.standing?.pausedWebhookIds ?? []
  }

  owner(): HostOwnerIdentity | null {
    return this.standing?.owner ?? null
  }

  onRefreshed(listener: () => void): () => void {
    this.refreshedListeners.add(listener)
    return () => { this.refreshedListeners.delete(listener) }
  }

  onChanged(listener: (standing: HostStanding | null) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  start(): void {
    this.stopped = false
    void this.refresh()
  }

  stop(): void {
    this.stopped = true
  }

  registrationChanged(hostId: string | null): void {
    if (this.standing?.hostId !== hostId) this.forget()
    if (!this.stopped) void this.refresh()
  }

  fresh(): Promise<void> {
    if (this.stopped || this.now() < this.nextReadAt) return this.inFlight ?? Promise.resolve()
    return this.refresh()
  }

  refresh(): Promise<void> {
    if (this.inFlight) return this.inFlight
    this.inFlight = this.refreshNow().finally(() => { this.inFlight = null })
    return this.inFlight
  }

  private async refreshNow(): Promise<void> {
    this.nextReadAt = this.now() + RETRY_MS
    const registration = this.deps.registration()
    const credential = registration ? this.deps.credential() : null
    if (!registration || !credential) {
      this.forget()
      return
    }
    const cloud = cloudApi(httpClient({ baseUrl: registration.directoryUrl, token: () => credential.hostAccessToken().catch(refusedAsNull), timeoutMs: REQUEST_TIMEOUT_MS, fetch: this.deps.fetchImpl }))
    const answer = await cloud.getHostOrganizations({ path: { hostId: registration.hostId } })
    if (answer.kind === 'signed-out' || (answer.kind === 'problem' && (answer.status === 401 || answer.status === 404))) {
      log.info('host_organizations_unregistered', { status: answer.kind === 'problem' ? answer.status : 'key_refused' })
      this.forget()
      this.deps.onRegistrationRefused?.()
      return
    }
    if (answer.kind !== 'ok') {
      log.warn(answer.kind === 'unreachable' ? 'host_organizations_unreachable' : 'host_organizations_refused', { error: failureError(answer).message })
      return
    }
    this.setStanding({ ...answer.value, refreshedAt: Date.now() })
    this.saveCache()
    this.nextReadAt = this.now() + FRESH_MS
    for (const listener of this.refreshedListeners) listener()
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private forget(): void {
    this.setStanding(null)
    if (this.deps.cachePath) rmSync(this.deps.cachePath, { force: true })
  }

  private loadCache(): void {
    const path = this.deps.cachePath
    if (!path || !existsSync(path)) return
    try {
      const cached = cachedStandingSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
      if (!cached.success) {
        log.warn('host_organizations_cache_unreadable', { issues: cached.error.issues.map((issue) => issue.path.join('.')) })
        return
      }
      this.standing = cached.data.standing
      log.info('host_organizations_cache_loaded', { organizations: this.standing.organizations.map((entry) => entry.organizationId), refreshedAt: this.standing.refreshedAt })
    } catch (error) {
      log.warn('host_organizations_cache_unreadable', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  private saveCache(): void {
    const path = this.deps.cachePath
    if (!path || !this.standing) return
    try {
      const temporary = `${path}.tmp`
      writeFileSync(temporary, JSON.stringify({ standing: this.standing }), { mode: 0o600 })
      chmodSync(temporary, 0o600)
      renameSync(temporary, path)
    } catch (error) {
      log.warn('host_organizations_cache_write_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  private setStanding(next: HostStanding | null): void {
    const before = JSON.stringify(this.standing && { ...this.standing, refreshedAt: 0 })
    const after = JSON.stringify(next && { ...next, refreshedAt: 0 })
    this.standing = next
    if (before === after) return
    log.info('host_organizations_changed', { organizations: next?.organizations.map((entry) => entry.organizationId) ?? [], kind: next?.kind ?? null })
    for (const listener of this.listeners) {
      try { listener(next) } catch (error) {
        log.warn('host_organizations_listener_failed', { error: error instanceof Error ? error.message : String(error) })
      }
    }
  }
}
