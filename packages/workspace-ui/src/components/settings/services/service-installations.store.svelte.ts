import { SvelteMap } from 'svelte/reactivity'
import { cloudAccount } from '@solus/client-core/cloud-account'
import { localApi } from '@solus/client-core/local-api'
import { webCloudApi } from '@solus/client-core/sdk/cloud-api'
import {
  SERVICE_CHANGE_BUSY,
  lastRunsView,
  serviceInstallationMessage,
  serviceInstallationRequests,
  type LastRunsView,
  type ServiceInstallationRefusal,
  type ServiceInstallationRequests,
} from '@solus/client-core/service-installations'
import type { ServiceInstallation, UpdateServiceInstallationRequest } from '@solus/contracts/services'

export interface ServicesScope {
  readonly consoleUrl: string
  readonly userId: string
  readonly organizationId: string
}

export type ServicesView =
  | { status: 'loading' }
  | { status: 'forbidden' }
  | { status: 'signed-out' }
  | { status: 'offline' }
  | { status: 'error'; message: string }
  | { status: 'ready'; installations: ServiceInstallation[] }

const keyOf = ({ consoleUrl, userId, organizationId }: ServicesScope): string => [consoleUrl, userId, organizationId].join('\n')

function accountRequests(): ServiceInstallationRequests | null {
  if (localApi.serviceInstallationsGet !== undefined) return localApi
  const account = cloudAccount()
  return account ? serviceInstallationRequests(webCloudApi(account.consoleUrl, account.session)) : null
}

export class ServiceInstallationsStore {
  selectedOrganizationId = $state<string | null>(null)
  busyInstallationId = $state<string | null>(null)
  private readonly views = new SvelteMap<string, ServicesView>()
  private readonly runViews = new SvelteMap<string, LastRunsView>()
  private readonly loads = new Map<string, symbol>()

  constructor(private readonly requests: () => ServiceInstallationRequests | null = accountRequests) {}

  viewFor(scope: ServicesScope): ServicesView | undefined {
    return this.views.get(keyOf(scope))
  }

  async load(scope: ServicesScope): Promise<void> {
    const key = keyOf(scope)
    const requests = this.requests()
    if (!requests) {
      this.views.set(key, { status: 'signed-out' })
      return
    }
    const load = Symbol()
    this.loads.set(key, load)
    if (this.views.get(key)?.status !== 'ready') this.views.set(key, { status: 'loading' })
    const result = await requests.serviceInstallationsGet(scope.organizationId)
    if (this.loads.get(key) !== load) return
    if (this.views.get(key)?.status === 'ready' && (result.kind === 'offline' || result.kind === 'error')) return
    this.views.set(key, result.kind === 'ok' ? { status: 'ready', installations: result.value } : failedView(result))
  }

  lastRuns(scope: ServicesScope, installationId: string): LastRunsView {
    return this.runViews.get(`${keyOf(scope)}\n${installationId}`) ?? { status: 'loading' }
  }

  async loadLastRuns(scope: ServicesScope, installationId: string): Promise<void> {
    const key = `${keyOf(scope)}\n${installationId}`
    const requests = this.requests()
    if (!requests) {
      this.runViews.set(key, lastRunsView({ kind: 'signed-out' }))
      return
    }
    const load = Symbol()
    this.loads.set(key, load)
    if (this.runViews.get(key)?.status !== 'ready') this.runViews.set(key, { status: 'loading' })
    const result = await requests.serviceInstallationRunsGet(installationId)
    if (this.loads.get(key) !== load) return
    this.loads.delete(key)
    if (this.runViews.get(key)?.status === 'ready' && (result.kind === 'offline' || result.kind === 'error')) return
    this.runViews.set(key, lastRunsView(result))
  }

  async change(scope: ServicesScope, installationId: string, request: UpdateServiceInstallationRequest): Promise<string | null> {
    const requests = this.requests()
    if (!requests) return serviceInstallationMessage({ kind: 'signed-out' })
    if (this.busyInstallationId) return SERVICE_CHANGE_BUSY
    this.busyInstallationId = installationId
    const result = await requests.serviceInstallationPatch(scope.organizationId, installationId, request)
    this.busyInstallationId = null
    if (result.kind === 'ok') {
      this.replace(scope, installationId, result.value)
      return null
    }
    if (result.kind === 'not-found') void this.load(scope)
    return serviceInstallationMessage(result)
  }

  async revoke(scope: ServicesScope, installationId: string): Promise<string | null> {
    const requests = this.requests()
    if (!requests) return serviceInstallationMessage({ kind: 'signed-out' })
    if (this.busyInstallationId) return SERVICE_CHANGE_BUSY
    this.busyInstallationId = installationId
    const result = await requests.serviceInstallationRevoke(scope.organizationId, installationId)
    this.busyInstallationId = null
    if (result.kind !== 'ok' && result.kind !== 'not-found') return serviceInstallationMessage(result)
    this.replace(scope, installationId, null)
    return null
  }

  private replace(scope: ServicesScope, installationId: string, installation: ServiceInstallation | null): void {
    const key = keyOf(scope)
    this.loads.delete(key)
    const view = this.views.get(key)
    if (view?.status !== 'ready') return
    this.views.set(key, {
      status: 'ready',
      installations: view.installations.flatMap((entry) => entry.id === installationId ? installation ?? [] : entry),
    })
  }
}

function failedView(refusal: ServiceInstallationRefusal): ServicesView {
  switch (refusal.kind) {
    case 'forbidden':
    case 'not-found': return { status: 'forbidden' }
    case 'signed-out': return { status: 'signed-out' }
    case 'offline': return { status: 'offline' }
    case 'error': return { status: 'error', message: refusal.message ?? `Solus Cloud could not give the services (${refusal.code}).` }
  }
}

export const serviceInstallationsStore = new ServiceInstallationsStore()
