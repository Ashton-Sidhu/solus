import type { AtlassianCliSetup, AtlassianCliSetupRequest, AtlassianCliSite } from '@solus/contracts/atlassian-cli'
import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { errorText, isUnsupportedHostError } from './integration-sign-ins.svelte'

export type CliSetupAction = AtlassianCliSetupRequest['action']

type CliSetupCommand = AtlassianCliSetupRequest extends infer Request ? Request extends { id: string } ? Omit<Request, 'id'> : never : never

export interface CliApiTokenInput {
  email: string
  token: string
  site: string
}

export interface CliSetupState {
  integrationId: string
  setup: AtlassianCliSetup | null
  status: 'loading' | 'loaded' | 'unsupported' | 'error'
  pending: CliSetupAction | null
  error: string
  openedCode: string | null
  sites: AtlassianCliSite[]
}

export class CliSetupsStore {
  readonly states = new SvelteMap<string, CliSetupState>()
  private watches = new Map<string, { count: number; stop: () => void }>()
  private drivers = new Map<string, number>()
  private acceptsAnyRevision = new Set<string>()
  private readSequence = new Map<string, number>()
  private requestSequence = new Map<string, number>()
  private opensNextCode = new Set<string>()

  constructor(private readonly openInBrowser: (url: string) => Promise<void>) {}

  watch(serverId: string, integrationId: string): () => void {
    this.ensure(serverId, integrationId)
    let watch = this.watches.get(serverId)
    if (!watch) {
      const stopChanged = serverConnections.eventsFor(serverId).subscribe('integration.cliSetupChanged', (event) => this.apply(serverId, event.setup))
      const stopStatus = serverConnections.onReadinessChange((hostId, status) => {
        if (hostId !== serverId) return
        if (status === 'ready') void this.read(serverId)
        else this.hostWentAway(serverId)
      })
      watch = { count: 0, stop: () => { stopChanged(); stopStatus() } }
      this.watches.set(serverId, watch)
      this.acceptsAnyRevision.add(serverId)
      void this.read(serverId)
    }
    const current = watch
    current.count++
    return () => {
      if (--current.count > 0) return
      current.stop()
      this.watches.delete(serverId)
    }
  }

  drive(serverId: string, integrationId: string): () => void {
    const release = this.watch(serverId, integrationId)
    this.drivers.set(serverId, (this.drivers.get(serverId) ?? 0) + 1)
    return () => {
      this.drivers.set(serverId, (this.drivers.get(serverId) ?? 1) - 1)
      release()
    }
  }

  reload(serverId: string): Promise<void> {
    return this.read(serverId)
  }

  async start(serverId: string, integrationId: string): Promise<void> {
    const setup = await this.request(serverId, integrationId, { action: 'install' }, 'Could not start the install.')
    if (setup?.install.state === 'done' && setup.signIn.state === 'waiting') await this.signIn(serverId, integrationId)
  }

  async signIn(serverId: string, integrationId: string, opensPage = true): Promise<void> {
    if (opensPage) this.opensNextCode.add(serverId)
    else this.opensNextCode.delete(serverId)
    const setup = await this.request(serverId, integrationId, { action: 'sign-in' }, 'Could not start the sign-in.')
    if (!setup) this.opensNextCode.delete(serverId)
  }

  async cancel(serverId: string, integrationId: string): Promise<void> {
    this.opensNextCode.delete(serverId)
    await this.request(serverId, integrationId, { action: 'cancel' }, 'Could not cancel.')
  }

  async cancelSignIn(serverId: string, integrationId: string): Promise<void> {
    const state = this.states.get(serverId)
    const signIn = state?.setup?.signIn.state
    if (state?.integrationId === integrationId && (signIn === 'starting' || signIn === 'code')) await this.cancel(serverId, integrationId)
  }

  async submitApiToken(serverId: string, integrationId: string, input: CliApiTokenInput): Promise<boolean> {
    this.opensNextCode.delete(serverId)
    return (await this.request(serverId, integrationId, { action: 'api-token', ...input }, 'Solus could not check the token. Try again.')) !== null
  }

  async chooseSite(serverId: string, integrationId: string, cloudId: string): Promise<boolean> {
    return (await this.request(serverId, integrationId, { action: 'choose-site', cloudId }, 'Could not save the site.')) !== null
  }

  async reloadSites(serverId: string, integrationId: string): Promise<void> {
    await this.request(serverId, integrationId, { action: 'reload-sites' }, 'Could not read the sites.')
  }

  async setRovoCommands(serverId: string, integrationId: string, enabled: boolean): Promise<void> {
    await this.request(serverId, integrationId, { action: 'rovo-commands', enabled }, 'Could not change Rovo commands.')
  }

  async openCodePage(serverId: string): Promise<void> {
    const state = this.states.get(serverId)
    const signIn = state?.setup?.signIn
    if (!state || signIn?.state !== 'code') return
    this.states.set(serverId, { ...state, openedCode: signIn.userCode })
    await this.openInBrowser(signIn.verificationUrl)
  }

  clearError(serverId: string): void {
    const state = this.states.get(serverId)
    if (state?.error) this.states.set(serverId, { ...state, error: '' })
  }

  private ensure(serverId: string, integrationId: string): CliSetupState {
    const state = this.states.get(serverId)
    if (state?.integrationId === integrationId) return state
    const next: CliSetupState = state ? { ...state, integrationId } : { integrationId, setup: null, status: 'loading', pending: null, error: '', openedCode: null, sites: [] }
    this.states.set(serverId, next)
    return next
  }

  private async read(serverId: string): Promise<void> {
    const state = this.states.get(serverId)
    if (!state) return
    const sequence = (this.readSequence.get(serverId) ?? 0) + 1
    this.readSequence.set(serverId, sequence)
    try {
      const setup = await serverConnections.apiFor(serverId).integrationCliSetup({ id: state.integrationId, action: 'read' })
      if (this.readSequence.get(serverId) === sequence) this.apply(serverId, setup)
    } catch (cause) {
      const current = this.states.get(serverId)
      if (!current || this.readSequence.get(serverId) !== sequence) return
      this.states.set(serverId, { ...current, status: isUnsupportedHostError(cause) ? 'unsupported' : 'error' })
    }
  }

  private async request(serverId: string, integrationId: string, command: CliSetupCommand, fallback: string): Promise<AtlassianCliSetup | null> {
    const state = this.ensure(serverId, integrationId)
    const sequence = (this.requestSequence.get(serverId) ?? 0) + 1
    this.requestSequence.set(serverId, sequence)
    this.states.set(serverId, { ...state, pending: command.action, error: '' })
    let setup: AtlassianCliSetup | null = null
    let error = ''
    try {
      setup = await serverConnections.apiFor(serverId).integrationCliSetup({ id: integrationId, ...command })
      this.apply(serverId, setup)
    } catch (cause) {
      error = errorText(cause, fallback)
    }
    const current = this.states.get(serverId)
    if (current) this.states.set(serverId, { ...current, error: error || current.error, pending: this.requestSequence.get(serverId) === sequence ? null : current.pending })
    return setup
  }

  private apply(serverId: string, setup: AtlassianCliSetup): void {
    const state = this.states.get(serverId)
    if (!state) return
    const isAnyRevision = this.acceptsAnyRevision.delete(serverId)
    if (!isAnyRevision && state.setup && setup.revision < state.setup.revision) return
    const sites = setup.site.state === 'choosing' || setup.site.state === 'done' ? setup.site.sites : setup.signIn.state === 'done' ? state.sites : []
    const installEnded = !!state.setup && state.setup.install.state !== 'done' && setup.install.state === 'done'
    this.states.set(serverId, { ...state, setup, status: 'loaded', sites })
    this.openCodeOfClick(serverId, setup)
    if (installEnded) this.signInAfterInstall(serverId)
  }

  private openCodeOfClick(serverId: string, setup: AtlassianCliSetup): void {
    const signIn = setup.signIn
    const state = this.states.get(serverId)
    if (!state) return
    if (signIn.state !== 'code') {
      if (signIn.state !== 'starting' && state.pending !== 'sign-in') this.opensNextCode.delete(serverId)
      return
    }
    if (!this.opensNextCode.delete(serverId)) return
    this.states.set(serverId, { ...state, openedCode: signIn.userCode })
    void this.openInBrowser(signIn.verificationUrl)
  }

  private signInAfterInstall(serverId: string): void {
    const state = this.states.get(serverId)
    if (!state?.setup || state.pending || !this.drivers.get(serverId)) return
    if (state.setup.signIn.state === 'waiting') void this.signIn(serverId, state.integrationId, false)
  }

  private hostWentAway(serverId: string): void {
    this.acceptsAnyRevision.add(serverId)
    this.readSequence.set(serverId, (this.readSequence.get(serverId) ?? 0) + 1)
    this.requestSequence.set(serverId, (this.requestSequence.get(serverId) ?? 0) + 1)
    this.opensNextCode.delete(serverId)
    const state = this.states.get(serverId)
    if (state?.pending) this.states.set(serverId, { ...state, pending: null })
  }
}
