import type { AtlassianCliSetup, AtlassianCliSetupRequest, AtlassianCliSite } from '@solus/contracts/atlassian-cli'
import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { errorText, isUnsupportedHostError } from './integration-sign-ins.svelte'

export type CliSetupAction = AtlassianCliSetupRequest['action']

/** One request of the setup without the integration it names. */
type CliSetupCommand = AtlassianCliSetupRequest extends infer Request ? Request extends { id: string } ? Omit<Request, 'id'> : never : never

/** What a person gives for the API token sign-in. Passed to the host in one call and not kept. */
export interface CliApiTokenInput {
  email: string
  token: string
  site: string
}

export interface CliSetupState {
  /** The `cli` integration of the host, which each request names. */
  integrationId: string
  /** The person's setup on the host. Null until the first read arrives. */
  setup: AtlassianCliSetup | null
  /** `unsupported`: the host is older than the Atlassian CLI server. */
  status: 'loading' | 'loaded' | 'unsupported' | 'error'
  /** The request that runs now. */
  pending: CliSetupAction | null
  /** Why the last request failed. */
  error: string
  /** The sign-in code whose page this client opened. Another client of the person did not open it. */
  openedCode: string | null
  /** The sites of the account, kept from the last list the host sent, for "Change site". */
  sites: AtlassianCliSite[]
}

/**
 * The person's setup of the Atlassian CLI server on each host
 * (docs/plans/atlassian-cli-server.md §13 and §15). The host owns the record:
 * this store reads it, follows `integration.cliSetupChanged`, keeps the copy
 * with the highest `revision`, and reads again after a reconnect. A component
 * reads `states` and calls the commands; each command is one
 * `integrationCliSetup` request, and its answer is the record after it.
 */
export class CliSetupsStore {
  /** One record for each host. */
  readonly states = new SvelteMap<string, CliSetupState>()
  private watches = new Map<string, { count: number; stop: () => void }>()
  /** Per host: the surfaces that drive the setup now, such as the connect dialog. */
  private drivers = new Map<string, number>()
  /** The hosts whose next record replaces the kept one whatever its revision: a host that started again counts from zero. */
  private acceptsAnyRevision = new Set<string>()
  /** Per host: bumped by each read, so an older read does not land. */
  private readSequence = new Map<string, number>()
  /** Per host: bumped by each request, so only the newest one ends `pending`. */
  private requestSequence = new Map<string, number>()
  /** The hosts whose next sign-in code opens its page: the code is the direct result of the person's click. */
  private opensNextCode = new Set<string>()

  /** `openInBrowser` opens a page on this device, never on the host. */
  constructor(private readonly openInBrowser: (url: string) => Promise<void>) {}

  /** Reads the setup of a host and follows its changes while a surface shows it. */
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
      // No event was followed while no surface watched: the kept copy can be from a host process that is gone.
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

  /**
   * A surface drives the setup while it is open: the connect dialog, or the
   * connect card. Then the sign-in starts by itself when the install is done
   * (§15). With no such surface, the step waits for the person.
   */
  drive(serverId: string, integrationId: string): () => void {
    const release = this.watch(serverId, integrationId)
    this.drivers.set(serverId, (this.drivers.get(serverId) ?? 0) + 1)
    return () => {
      this.drivers.set(serverId, (this.drivers.get(serverId) ?? 1) - 1)
      release()
    }
  }

  /** Reads the setup again, after a read that failed. */
  reload(serverId: string): Promise<void> {
    return this.read(serverId)
  }

  /**
   * The person asked to connect. The install starts; when the CLI is on the
   * host already, the sign-in follows as the direct result of that click, so
   * its page opens. After a download, the sign-in does not take the focus.
   */
  async start(serverId: string, integrationId: string): Promise<void> {
    const setup = await this.request(serverId, integrationId, { action: 'install' }, 'Could not start the install.')
    if (setup?.install.state === 'done' && setup.signIn.state === 'waiting') await this.signIn(serverId, integrationId)
  }

  /** Starts the OAuth sign-in; also "New code". `opensPage`: the person asked for it now, so the page of its code opens. */
  async signIn(serverId: string, integrationId: string, opensPage = true): Promise<void> {
    if (opensPage) this.opensNextCode.add(serverId)
    else this.opensNextCode.delete(serverId)
    const setup = await this.request(serverId, integrationId, { action: 'sign-in' }, 'Could not start the sign-in.')
    if (!setup) this.opensNextCode.delete(serverId)
  }

  /** Stops the person's sign-in, else the download. */
  async cancel(serverId: string, integrationId: string): Promise<void> {
    this.opensNextCode.delete(serverId)
    await this.request(serverId, integrationId, { action: 'cancel' }, 'Could not cancel.')
  }

  /** Ends a sign-in that runs, as when the surface that started it closes. A download continues: it is the host's. */
  async cancelSignIn(serverId: string, integrationId: string): Promise<void> {
    const state = this.states.get(serverId)
    const signIn = state?.setup?.signIn.state
    if (state?.integrationId === integrationId && (signIn === 'starting' || signIn === 'code')) await this.cancel(serverId, integrationId)
  }

  /** Signs in with an API token. True when Atlassian accepted it. The values are not kept here, also not in an error. */
  async submitApiToken(serverId: string, integrationId: string, input: CliApiTokenInput): Promise<boolean> {
    this.opensNextCode.delete(serverId)
    return (await this.request(serverId, integrationId, { action: 'api-token', ...input }, 'Solus could not check the token. Try again.')) !== null
  }

  /** The person picked a site; also the change of the site of a complete connection. True when the host took it. */
  async chooseSite(serverId: string, integrationId: string, cloudId: string): Promise<boolean> {
    return (await this.request(serverId, integrationId, { action: 'choose-site', cloudId }, 'Could not save the site.')) !== null
  }

  async reloadSites(serverId: string, integrationId: string): Promise<void> {
    await this.request(serverId, integrationId, { action: 'reload-sites' }, 'Could not read the sites.')
  }

  async setRovoCommands(serverId: string, integrationId: string, enabled: boolean): Promise<void> {
    await this.request(serverId, integrationId, { action: 'rovo-commands', enabled }, 'Could not change Rovo commands.')
  }

  /** Opens the page of the sign-in code on this device: the person's own click. */
  async openCodePage(serverId: string): Promise<void> {
    const state = this.states.get(serverId)
    const signIn = state?.setup?.signIn
    if (!state || signIn?.state !== 'code') return
    this.states.set(serverId, { ...state, openedCode: signIn.userCode })
    await this.openInBrowser(signIn.verificationUrl)
  }

  /** Forgets the error of the last request, such as when the person leaves the form that showed it. */
  clearError(serverId: string): void {
    const state = this.states.get(serverId)
    if (state?.error) this.states.set(serverId, { ...state, error: '' })
  }

  private ensure(serverId: string, integrationId: string): CliSetupState {
    const state = this.states.get(serverId)
    if (state?.integrationId === integrationId) return state
    // A record that was removed and added again has a new id; the setup is the person's, so it stays.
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

  /** Keeps the record when it is not older than the kept one. */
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

  /** A code that is the direct result of the person's click opens its page, one time. */
  private openCodeOfClick(serverId: string, setup: AtlassianCliSetup): void {
    const signIn = setup.signIn
    const state = this.states.get(serverId)
    if (!state) return
    if (signIn.state !== 'code') {
      // The sign-in ended with no code. A record from before the request was answered does not say that.
      if (signIn.state !== 'starting' && state.pending !== 'sign-in') this.opensNextCode.delete(serverId)
      return
    }
    if (!this.opensNextCode.delete(serverId)) return
    this.states.set(serverId, { ...state, openedCode: signIn.userCode })
    void this.openInBrowser(signIn.verificationUrl)
  }

  /**
   * The install ended while a surface drives the setup: the sign-in starts.
   * The person's click was before the download, so no page opens. An install
   * that was done before the surface opened starts nothing here: the click
   * that opened the surface does (`start`).
   */
  private signInAfterInstall(serverId: string): void {
    const state = this.states.get(serverId)
    if (!state?.setup || state.pending || !this.drivers.get(serverId)) return
    if (state.setup.signIn.state === 'waiting') void this.signIn(serverId, state.integrationId, false)
  }

  /** The host is gone: a request in flight cannot answer, and the host can come back as a new process. */
  private hostWentAway(serverId: string): void {
    this.acceptsAnyRevision.add(serverId)
    this.readSequence.set(serverId, (this.readSequence.get(serverId) ?? 0) + 1)
    this.requestSequence.set(serverId, (this.requestSequence.get(serverId) ?? 0) + 1)
    this.opensNextCode.delete(serverId)
    const state = this.states.get(serverId)
    if (state?.pending) this.states.set(serverId, { ...state, pending: null })
  }
}
