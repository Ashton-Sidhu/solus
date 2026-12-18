import { SERVICE_CHANGE_BUSY, lastRunsView, serviceInstallationMessage, type LastRunsView, type ServiceInstallationRefusal } from '@solus/client-core/service-installations'
import type { ServiceInstallation, UpdateServiceInstallationRequest } from '@solus/contracts/services'
import { Listeners } from '../../lib/listeners'
import type { AccountSession } from './account-session'

export type ServicesView =
  | { readonly status: 'loading' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'signed-out' }
  | { readonly status: 'offline' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'ready'; readonly installations: readonly ServiceInstallation[] }

const LOADING: ServicesView = { status: 'loading' }
const LOADING_RUNS: LastRunsView = { status: 'loading' }

type ServicesAccount = Pick<AccountSession, 'view' | 'changes' | 'serviceInstallationRequests'>

export class ServiceInstallations {
  readonly changes = new Listeners()
  busyInstallationId: string | null = null
  private views = new Map<string, ServicesView>()
  private runViews = new Map<string, LastRunsView>()
  private readonly loads = new Map<string, symbol>()
  private accountKey: string | null

  constructor(private readonly account: ServicesAccount) {
    this.accountKey = this.readAccountKey()
    account.changes.subscribe(() => this.followAccount())
  }

  viewFor(organizationId: string): ServicesView {
    return this.views.get(organizationId) ?? LOADING
  }

  async load(organizationId: string): Promise<void> {
    const load = Symbol()
    this.loads.set(organizationId, load)
    if (this.viewFor(organizationId).status !== 'ready') this.setView(organizationId, LOADING)
    const result = await this.account.serviceInstallationRequests().serviceInstallationsGet(organizationId)
    if (this.loads.get(organizationId) !== load) return
    if (this.viewFor(organizationId).status === 'ready' && (result.kind === 'offline' || result.kind === 'error')) return
    this.setView(organizationId, result.kind === 'ok' ? { status: 'ready', installations: result.value } : failedView(result))
  }

  lastRuns(installationId: string): LastRunsView {
    return this.runViews.get(installationId) ?? LOADING_RUNS
  }

  async loadLastRuns(installationId: string): Promise<void> {
    const load = Symbol()
    this.loads.set(installationId, load)
    if (this.lastRuns(installationId).status === 'failed') this.setRuns(installationId, LOADING_RUNS)
    const result = await this.account.serviceInstallationRequests().serviceInstallationRunsGet(installationId)
    if (this.loads.get(installationId) !== load) return
    this.loads.delete(installationId)
    if (this.lastRuns(installationId).status === 'ready' && (result.kind === 'offline' || result.kind === 'error')) return
    this.setRuns(installationId, lastRunsView(result))
  }

  change(organizationId: string, installationId: string, request: UpdateServiceInstallationRequest): Promise<string | null> {
    return this.write(installationId, async (accountKey) => {
      const result = await this.account.serviceInstallationRequests().serviceInstallationPatch(organizationId, installationId, request)
      if (this.accountKey !== accountKey) return null
      if (result.kind === 'ok') {
        this.replace(organizationId, installationId, result.value)
        return null
      }
      if (result.kind === 'not-found') void this.load(organizationId)
      return serviceInstallationMessage(result)
    })
  }

  revoke(organizationId: string, installationId: string): Promise<string | null> {
    return this.write(installationId, async (accountKey) => {
      const result = await this.account.serviceInstallationRequests().serviceInstallationRevoke(organizationId, installationId)
      if (this.accountKey !== accountKey) return null
      if (result.kind !== 'ok' && result.kind !== 'not-found') return serviceInstallationMessage(result)
      this.replace(organizationId, installationId, null)
      return null
    })
  }

  private async write(installationId: string, send: (accountKey: string | null) => Promise<string | null>): Promise<string | null> {
    if (this.busyInstallationId) return SERVICE_CHANGE_BUSY
    this.busyInstallationId = installationId
    this.changes.notify()
    try {
      return await send(this.accountKey)
    } finally {
      this.busyInstallationId = null
      this.changes.notify()
    }
  }

  private replace(organizationId: string, installationId: string, installation: ServiceInstallation | null): void {
    this.loads.delete(organizationId)
    const view = this.viewFor(organizationId)
    if (view.status !== 'ready') return
    this.setView(organizationId, {
      status: 'ready',
      installations: view.installations.flatMap((entry) => entry.id === installationId ? installation ?? [] : entry),
    })
  }

  private readAccountKey(): string | null {
    const { view } = this.account
    return view.kind === 'signed-in' ? `${view.origin}\n${view.identity.sub}` : null
  }

  private followAccount(): void {
    const accountKey = this.readAccountKey()
    if (accountKey === this.accountKey) return
    this.accountKey = accountKey
    this.views = new Map()
    this.runViews = new Map()
    this.loads.clear()
    this.changes.notify()
  }

  private setRuns(installationId: string, view: LastRunsView): void {
    this.runViews.set(installationId, view)
    this.changes.notify()
  }

  private setView(organizationId: string, view: ServicesView): void {
    this.views.set(organizationId, view)
    this.changes.notify()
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
