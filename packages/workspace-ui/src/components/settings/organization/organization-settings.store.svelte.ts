import { SvelteMap } from 'svelte/reactivity'
import type { PolicyApiResult } from '@solus/contracts/host-api'
import type { InsightsVisibility, OrganizationHostRules, OrganizationResponse, UpdateOrganizationRequest } from '@solus/contracts/policy-api'
import type { DirectoryMember, OrganizationDirectory } from '@solus/contracts/uplink'
import type { PolicyCloudRequests } from '@solus/client-core/settings-requests'
import { uplinkAccountSource } from '@solus/client-core/uplink-account'
import { accountSettingsRequests } from '../../../contexts/account/account-sync.store.svelte'
import { organizationSettingsMessage, sameHostRules } from './lib/organization-settings'

export type OrganizationSettingsView =
  | { status: 'loading' }
  | { status: 'forbidden' }
  | { status: 'signed-out' }
  | { status: 'offline' }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      settings: OrganizationResponse
      members: DirectoryMember[] | null
      isSaving: boolean
      saveError: string | null
    }

type ReadyView = Extract<OrganizationSettingsView, { status: 'ready' }>

export class OrganizationSettingsStore {
  readonly views = new SvelteMap<string, OrganizationSettingsView>()
  selectedOrganizationId = $state<string | null>(null)
  private readonly loads = new Map<string, symbol>()

  constructor(
    private readonly requests: () => PolicyCloudRequests | null = accountSettingsRequests,
    private readonly readDirectory: (organizationId: string) => Promise<OrganizationDirectory | null> = async (organizationId) =>
      await uplinkAccountSource()?.loadOrganizationDirectory(organizationId) ?? null,
  ) {}

  viewFor(origin: string, organizationId: string): OrganizationSettingsView | undefined {
    return this.views.get(viewKey(origin, organizationId))
  }

  async load(origin: string, organizationId: string): Promise<void> {
    const key = viewKey(origin, organizationId)
    const requests = this.requests()
    if (!requests) {
      this.views.set(key, { status: 'signed-out' })
      return
    }
    const load = Symbol()
    this.loads.set(key, load)
    if (this.views.get(key)?.status !== 'ready') this.views.set(key, { status: 'loading' })
    const [result, directory] = await Promise.all([requests.organizationGet(organizationId), this.readDirectory(organizationId).catch(() => null)])
    if (this.loads.get(key) !== load) return
    if (result.kind === 'ok') return this.show(key, result.value, directory?.members)
    if (this.views.get(key)?.status === 'ready' && (result.kind === 'offline' || result.kind === 'error')) return
    this.views.set(key, failedView(result))
  }

  rename(origin: string, organizationId: string, name: string): Promise<boolean> {
    const ready = this.ready(origin, organizationId)
    const trimmed = name.trim()
    if (!ready || !trimmed || trimmed === ready.settings.name || !ready.settings.administers) return Promise.resolve(false)
    return this.write(origin, organizationId, { name: trimmed })
  }

  saveHostRules(origin: string, organizationId: string, hostRules: OrganizationHostRules): Promise<boolean> {
    const ready = this.ready(origin, organizationId)
    if (!ready || sameHostRules(ready.settings.hostRules, hostRules) || !ready.settings.administers) return Promise.resolve(false)
    return this.write(origin, organizationId, { hostRules })
  }

  setInsightsVisibility(origin: string, organizationId: string, insightsVisibility: InsightsVisibility): Promise<boolean> {
    const ready = this.ready(origin, organizationId)
    if (!ready || !ready.settings.administers || ready.settings.insightsVisibility === insightsVisibility) return Promise.resolve(false)
    return this.write(origin, organizationId, { insightsVisibility })
  }

  private async write(origin: string, organizationId: string, patch: UpdateOrganizationRequest): Promise<boolean> {
    const key = viewKey(origin, organizationId)
    const ready = this.ready(origin, organizationId)
    const requests = this.requests()
    if (!ready || ready.isSaving) return false
    if (!requests) {
      ready.saveError = organizationSettingsMessage({ kind: 'signed-out' })
      return false
    }
    ready.isSaving = true
    ready.saveError = null
    const result = await requests.organizationPatch(organizationId, ready.settings.version, patch)
    if (result.kind === 'conflict') {
      const newer = await requests.organizationGet(organizationId)
      if (newer.kind === 'ok') this.show(key, newer.value)
    }
    ready.isSaving = false
    if (result.kind === 'ok') {
      this.show(key, result.value)
      return true
    }
    const current = this.ready(origin, organizationId)
    if (current) current.saveError = organizationSettingsMessage(result)
    return false
  }

  private show(key: string, settings: OrganizationResponse, members?: DirectoryMember[]): void {
    const current = this.views.get(key)
    if (current?.status === 'ready') {
      current.settings = settings
      if (members) current.members = members
      return
    }
    const ready = $state<ReadyView>({ status: 'ready', settings, members: members ?? null, isSaving: false, saveError: null })
    this.views.set(key, ready)
  }

  private ready(origin: string, organizationId: string): ReadyView | null {
    const view = this.viewFor(origin, organizationId)
    return view?.status === 'ready' ? view : null
  }
}

function viewKey(origin: string, organizationId: string): string {
  return `${origin}\n${organizationId}`
}

function failedView(result: Exclude<PolicyApiResult<OrganizationResponse>, { kind: 'ok' }>): OrganizationSettingsView {
  switch (result.kind) {
    case 'forbidden': return { status: 'forbidden' }
    case 'signed-out': return { status: 'signed-out' }
    case 'offline': return { status: 'offline' }
    default: return { status: 'error', message: organizationSettingsMessage(result) ?? 'Solus Cloud did not answer.' }
  }
}

export const organizationSettingsStore = new OrganizationSettingsStore()
