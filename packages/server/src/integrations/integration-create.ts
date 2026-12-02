import { integrationSlug, solusServerIdOf, type Integration, type IntegrationAuth, type IntegrationAuthChoice, type IntegrationCommandCreateRequest, type IntegrationIdleStop, type IntegrationOAuthClientInput, type IntegrationLaunch, type IntegrationProbeResult, type IntegrationProbeUndeterminedReason, type IntegrationPlaceKeys, type IntegrationUpdateRequest, type IntegrationUrlCreateRequest } from '@solus/contracts/integration-types'
import { basename } from 'node:path'
import { splitCommandLine } from '@solus/contracts/integrations/command-line'
import { OAuthSignInError } from '@solus/contracts/integrations/oauth-protocol'
import { organizationForNew, recordScopeOf, type Principal } from '../admission/principal'
import { createLogger } from '../logger'
import { resolveHomePath } from '../platform/paths'
import { resolveProjectKey, resolveProjectRoot } from '../project-config/project-config'
import type { HostEventPublisher } from '../transport/events/host-event-publisher'
import { cliSkipLog } from './cli-skips'
import { COMMAND_CHANGE_REFUSAL, HOST_REFERENCE_REFUSAL, mayRunCommands } from './command-admission'
import type { IntegrationConnections } from './connections'
import type { IntegrationGateway } from './gateway'
import { googleWorkspaceAuth, retiredGoogleConnectorMessage } from './google-workspace'
import type { IntegrationCreateInput, IntegrationPatch, IntegrationPlaceColumns, IntegrationStore } from './integration-store'
import type { IntegrationOAuth } from './oauth'
import { probeMcpServer } from './probe'
import { isCliServerAddress, probeSolusServer } from './solus-servers'
import { stdioServerAddress } from './stdio-process'
import type { HostCredentialReference } from './host-credentials'

const log = createLogger('integrations', 'integration-create.ts')

/** Why a probe decided nothing, as the person reads it. */
const UNDETERMINED_MESSAGES = {
  unavailable: 'The server is unavailable right now. Try again later.',
  unreachable: 'Solus could not reach the server.',
  timeout: 'The server did not answer in time.',
  redirected: 'The server redirected the request. Use the address it redirects to.',
  refused: 'The server refused the request, or the address is not public.',
  not_mcp: 'The address did not answer as an MCP server.',
  initialize_error: 'The server refused to start an MCP session.',
  tools_error: 'The server did not list its tools.',
  oauth_unusable: 'The server advertises a sign-in that Solus cannot use.',
} satisfies Record<IntegrationProbeUndeterminedReason, string>

/** The probe decided nothing, so no integration is written. */
export class IntegrationProbeRefusedError extends Error {
  constructor(readonly reason: IntegrationProbeUndeterminedReason) {
    super(UNDETERMINED_MESSAGES[reason])
    this.name = 'IntegrationProbeRefusedError'
  }
}

/**
 * How an address connects: a remote server is probed over the network; a
 * Solus MCP server's code decides its own auth (§13.6). A server on the host's
 * own loopback is allowed; other private addresses stay refused.
 */
export function probeAddress(url: string): Promise<IntegrationProbeResult> {
  const googleAuth = googleWorkspaceAuth(url)
  if (googleAuth) return Promise.resolve({ outcome: 'oauth', auth: googleAuth, signals: [] })
  return solusServerIdOf(url) ? Promise.resolve(probeSolusServer(url)) : probeMcpServer(url, { allowLoopback: true })
}

/** Probe an address before it is stored; an undetermined answer refuses the write. */
export async function probeForWrite(url: string, headers?: Extract<IntegrationAuth, { kind: 'headers' }>) {
  const probe = await probeAddress(url)
  if (headers) {
    foundAuth(headers, probe)
    return { auth: headers }
  }
  if (probe.outcome === 'undetermined') throw new IntegrationProbeRefusedError(probe.reason)
  return probe
}

/** The undetermined answers that say the server was not reached: they refuse an add even when the person chose the authentication. */
const NOT_REACHED = new Set<IntegrationProbeUndeterminedReason>(['unreachable', 'timeout', 'redirected', 'unavailable'])

const NO_OAUTH_MESSAGE = 'The server does not offer an OAuth sign-in. Choose another authentication.'

/**
 * Probe an address, then give its auth from the person's choice and the probe
 * (docs/plans/mcp-add-server.md): for a new server, or a new address of a
 * server whose headers the person chose. `automatic` keeps what the probe found.
 * `oauth` needs OAuth the probe found, on a refusal or offered by a server
 * that also works without it. `bearer`, `none`, and `headers` need only a
 * server the probe reached.
 */
export async function chosenAuth(url: string, choice: IntegrationAuthChoice, oauth: IntegrationWritesDeps['oauth']): Promise<IntegrationAuth> {
  // The server that runs a vendor's CLI has a setup of its own (atlassian-cli-server.md §13): nothing is probed and no choice replaces it.
  if (isCliServerAddress(url)) return { kind: 'cli' }
  // A Solus MCP server's code decides its sign-in (§13.6): no choice replaces it.
  if (solusServerIdOf(url) && choice.kind !== 'automatic' && choice.kind !== 'oauth') throw new Error('A Solus MCP server signs in as Solus sets it up. Choose Automatic.')
  const found = foundAuth(choice, await probeAddress(url))
  switch (choice.kind) {
    case 'automatic':
      return found ?? { kind: 'none' }
    case 'oauth':
      return oauthOf(url, found, oauth)
    case 'bearer':
      return { kind: 'bearer', scheme: found?.kind === 'bearer' && found.scheme !== 'unspecified' ? found.scheme : 'bearer' }
    case 'none':
      return { kind: 'none' }
    case 'headers':
      return { kind: 'headers', names: choice.names }
  }
}

/**
 * The auth the probe found, or null when it decided nothing but reached the
 * server and the person chose an authentication that does not need its answer.
 * An address that is not public sends no request, so it stays refused.
 */
function foundAuth(choice: IntegrationAuthChoice, probe: IntegrationProbeResult): IntegrationAuth | null {
  if (probe.outcome !== 'undetermined') return probe.auth
  const reached = !NOT_REACHED.has(probe.reason) && probe.signals.some((signal) => signal.kind === 'request')
  if (choice.kind === 'automatic' || choice.kind === 'oauth' || !reached) throw new IntegrationProbeRefusedError(probe.reason)
  return null
}

/** The OAuth the probe found: on a refusal, or offered by a server that also works without it, read from the address it names. */
async function oauthOf(url: string, found: IntegrationAuth | null, oauth: IntegrationWritesDeps['oauth']): Promise<IntegrationAuth> {
  if (found?.kind === 'oauth') return found
  if (found?.kind !== 'none' || !found.oauth) throw new Error(NO_OAUTH_MESSAGE)
  try {
    return await oauth.oauthAuthAt(url, found.oauth.discover)
  } catch (error) {
    throw new Error(error instanceof OAuthSignInError ? error.message : NO_OAUTH_MESSAGE, { cause: error })
  }
}

/**
 * A server's auth at a new address. Headers are the person's choice, not the
 * probe's, so they stay and the new address only has to be reached; other auth
 * comes from a new probe, and an `oauth` server keeps the scopes the person chose.
 */
export async function authAtNewAddress(existing: Integration, url: string, oauth: IntegrationWritesDeps['oauth']): Promise<IntegrationAuth> {
  const auth = existing.auth.kind === 'headers' ? await chosenAuth(url, existing.auth, oauth) : (await probeForWrite(url)).auth
  if (auth.kind === 'oauth' && existing.auth.kind === 'oauth' && existing.auth.scopes) auth.scopes = existing.auth.scopes
  return auth
}

export interface IntegrationWritesDeps {
  store: IntegrationStore
  events: HostEventPublisher
  /**
   * The person's agent profile (plans/020-agent-profile.md); absent where no profile applies.
   * A removal leaves it first, so no host's next pull brings the record back.
   */
  profile?: {
    saved(principal: Principal, integration: Integration): Promise<void>
    removing(principal: Principal, integration: Integration): Promise<void>
  }
  gateway: Pick<IntegrationGateway, 'forget' | 'invalidate' | 'idleStopChanged'>
  connections: Pick<IntegrationConnections, 'removeAllFor'>
  /** The OAuth of a server the person chose OAuth for, and the owner's client they gave with it. */
  oauth: Pick<IntegrationOAuth, 'oauthAuthAt' | 'withOwnerClient' | 'registerAhead'>
}

/**
 * The one writer of integration records (docs/plans/mcp-integrations.md §12):
 * Settings (`integrationCreate`, `integrationUpdate`), the agent
 * (`connect_integration`, §13.2), and Found (mcp-first-class.md §8.3) add and
 * change a record here, so each write tells the gateway, the CLI skip log, the
 * clients, and the profile the same way. A new record starts in the
 * principal's organization for new records.
 */
export class IntegrationWrites {
  constructor(private readonly deps: IntegrationWritesDeps) {}

  /**
   * Probe, then write a new server at a URL owned by `owner`, with the
   * authentication the person chose (`automatic` when left out). With OAuth,
   * the chosen scopes go on the record and the owner's client is saved. With
   * `projectRoot` it joins only that project's runs (§8.4).
   */
  /** The client ID the server gave Solus when Solus registered itself, kept for the owner's client form (docs/plans/mcp-oauth-callback.md). */
  recordRegisteredClient(integration: Integration, clientId: string): void {
    if (integration.auth.kind !== 'oauth') return
    this.deps.store.update(integration.id, { auth: { ...integration.auth, registeredClientId: clientId } }, integration.organizationId)
    void this.deps.events.broadcast('integration.changed', { integrationId: integration.id, change: 'updated' })
  }

  async addServer(principal: Principal, owner: string, request: IntegrationUrlCreateRequest, place?: NewRecordPlace, hostReferences?: HostCredentialReference[]): Promise<Integration> {
    if (hostReferences?.length && !mayRunCommands(principal)) throw new Error(HOST_REFERENCE_REFUSAL)
    const retired = retiredGoogleConnectorMessage(request.url)
    if (retired) throw new Error(retired)
    const choice = request.auth ?? { kind: 'automatic' }
    const auth = await chosenAuth(request.url, choice, this.deps.oauth)
    const oauthChoice = choice.kind === 'automatic' || choice.kind === 'oauth' ? choice : null
    if (auth.kind === 'oauth' && oauthChoice?.scopes) auth.scopes = oauthChoice.scopes
    const input: IntegrationCreateInput = { name: request.name, url: request.url, slug: integrationSlug(request.slug ?? request.name), auth, hostReferences }
    if (place) Object.assign(input, placeColumns(place))
    let integration = this.deps.store.create(input, organizationForNew(principal), owner)
    const client = auth.kind === 'oauth' ? oauthChoice?.client : undefined
    if (client) integration = await this.withClient(integration, client)
    else if (auth.kind === 'oauth' && auth.registration === 'dynamic') {
      // The client ID the server gives Solus is on the record before the sign-in step shows.
      await this.deps.oauth.registerAhead(integration)
      integration = this.deps.store.get(integration.id, integration.organizationId) ?? integration
    }
    // The kind only: a header name or a scope is the person's setup, not a fact to log.
    log.info('integration_server_added', { integrationId: integration.id, choice: choice.kind, auth: auth.kind, client: client !== undefined })
    void this.deps.events.broadcast('integration.changed', { integrationId: integration.id, change: 'created' })
    this.toProfile(principal, integration)
    return integration
  }

  /**
   * The owner's client given with the add. A client the host cannot save (the
   * issuer did not answer, or no safe store) takes the new record back, so the
   * person adds the server again rather than find a record without their client.
   */
  private async withClient(integration: Integration, client: IntegrationOAuthClientInput): Promise<Integration> {
    try {
      const auth = await this.deps.oauth.withOwnerClient(integration, client)
      return this.deps.store.update(integration.id, { auth }, integration.organizationId) ?? integration
    } catch (error) {
      this.deps.store.remove(integration.id, integration.organizationId)
      throw error
    }
  }

  /**
   * Write a new `stdio` integration (mcp-first-class.md §7). It starts
   * nothing: the person starts it from Settings, after they saw the command.
   * The caller checks `host.admin` (§7.2). A command is not an agent profile
   * entry, so the profile does not hear of it (§7.8). With `projectPath` it
   * joins only that project's runs, and runs in the project's root when it
   * names no folder (§8.4).
   */
  addCommand(principal: Principal, owner: string, request: IntegrationCommandCreateRequest, options: { hostReferences?: HostCredentialReference[]; codebase?: { codebaseId: string; codebaseName: string } } = {}): Integration {
    const { hostReferences, codebase } = options
    if (hostReferences?.length && !mayRunCommands(principal)) throw new Error(HOST_REFERENCE_REFUSAL)
    const launch: IntegrationLaunch = { ...launchOfRequest(request) }
    const projectRoot = request.projectPath ? resolveProjectRoot(resolveHomePath(request.projectPath)) : null
    launch.cwd ??= projectRoot ?? undefined
    if (launch.cwd === undefined) delete launch.cwd
    const input: IntegrationCreateInput = { name: request.name, url: stdioServerAddress(launch), slug: integrationSlug(request.slug ?? request.name), auth: commandAuth(request.envNames), launch, hostReferences }
    if (projectRoot) Object.assign(input, projectOf(projectRoot))
    else if (codebase) Object.assign(input, codebase)
    const integration = this.deps.store.create(input, organizationForNew(principal), owner)
    // Neither the command nor its arguments are logged: an argument can hold a secret.
    log.info('integration_command_added', { integrationId: integration.id, envNames: request.envNames.length, project: projectRoot !== null })
    void this.deps.events.broadcast('integration.changed', { integrationId: integration.id, change: 'created' })
    return integration
  }

  /**
   * A new command or new names for a `stdio` integration (§7.6): `host.admin`
   * only. The verdict and the facts belonged to the old command (§7.5), so they
   * go and the process stops; every person gives values for new names again.
   */
  changeCommand(existing: Integration, request: Pick<IntegrationUpdateRequest, 'name' | 'disabledTools' | 'launch' | 'envNames'>, principal: Principal, hostReferences?: HostCredentialReference[]): Integration {
    if (!mayRunCommands(principal)) throw new Error(COMMAND_CHANGE_REFUSAL)
    const patch: IntegrationPatch = { name: request.name, disabledTools: request.disabledTools, hostReferences }
    if (request.launch) {
      patch.launch = request.launch
      patch.url = stdioServerAddress(request.launch)
    }
    if (request.envNames) patch.auth = commandAuth(request.envNames)
    const integration = this.updated(existing, patch, principal)
    this.deps.gateway.forget(existing.id)
    if (request.envNames) this.deps.connections.removeAllFor(existing)
    this.changed(existing)
    return integration
  }

  /**
   * When the host stops a command without use: `host.admin` only, since a
   * command that never stops keeps a process on the host. A running process
   * keeps running and takes the new time from now.
   */
  changeIdleStop(existing: Integration, idleStop: IntegrationIdleStop, principal: Principal): Integration {
    if (!mayRunCommands(principal)) throw new Error(COMMAND_CHANGE_REFUSAL)
    const integration = this.updated(existing, { idleStop }, principal)
    this.deps.gateway.idleStopChanged(existing.id)
    log.info('integration_idle_stop_changed', { integrationId: existing.id, idleStop })
    void this.deps.events.broadcast('integration.changed', { integrationId: existing.id, change: 'updated' })
    return integration
  }

  /**
   * A server's new name, address, auth, or tool filter. The caller probed a new
   * address. New header names drop every person's values, as new names of a
   * command do: each person gives values for the new names again.
   */
  changeServer(existing: Integration, patch: Pick<IntegrationPatch, 'name' | 'url' | 'auth' | 'disabledTools' | 'hostReferences'>, principal: Principal): Integration {
    if (patch.hostReferences?.length && !mayRunCommands(principal)) throw new Error(HOST_REFERENCE_REFUSAL)
    const integration = this.updated(existing, patch, principal)
    // Turning tools on or off keeps the upstream session: the filter is on the record.
    if (patch.name !== undefined || patch.url !== undefined || patch.auth !== undefined) this.deps.gateway.invalidate(existing.id)
    if (headerNamesOf(existing) !== headerNamesOf(integration)) this.deps.connections.removeAllFor(existing)
    this.changed(existing)
    this.toProfile(principal, integration)
    return integration
  }

  /**
   * Turn the owner's record off in one project or codebase, or on again
   * (docs/plans/project-mcp-servers.md). It stays on in every other place.
   * The switch is this host's: the agent profile does not carry it.
   */
  switchIn(existing: Integration, place: { projectKey: string } | { codebaseId: string }, enabled: boolean, principal: Principal): Integration {
    const integration = this.deps.store.setOffIn(existing.id, place, !enabled, recordScopeOf(principal))
    if (!integration) throw new Error('That integration is no longer on this host.')
    this.changed(existing)
    return integration
  }

  /**
   * A new project server replaces the owner's all-projects server of its name
   * in its project, so each tool shows once (docs/plans/project-mcp-servers.md,
   * decision 6). Answers the server it turned off, or null. A codebase run
   * leaves the other out by itself (decision 10), so a codebase server writes no switch.
   */
  replaceSameName(projectServer: Integration, principal: Principal): Integration | null {
    const projectKey = projectServer.projectKey
    if (projectKey === undefined) return null
    const same = this.deps.store.list(recordScopeOf(principal), projectServer.ownerKey)
      .find((integration) => integration.projectKey === undefined && integration.name.toLowerCase() === projectServer.name.toLowerCase())
    if (!same || (same.offInProjects ?? []).includes(projectKey)) return null
    return this.switchIn(same, { projectKey }, false, principal)
  }

  /**
   * Make the record available in one project or codebase, or in all projects
   * with null (docs/plans/project-mcp-servers.md, decisions 7 and 13). The
   * record keeps its id, slug, sign-ins, and tool switches, so its tool names
   * stay. Only an all-projects record is an agent profile entry, so a move to
   * one place leaves the profile first, and a move to all projects joins it.
   */
  async move(existing: Integration, to: NewRecordPlace | null, principal: Principal): Promise<Integration> {
    const scope = recordScopeOf(principal)
    const isForAll = existing.projectKey === undefined && existing.codebaseId === undefined
    const columns = to ? placeColumns(to) : null
    if (columns === null ? isForAll : 'projectKey' in columns ? columns.projectKey === existing.projectKey : columns.codebaseId === existing.codebaseId) return existing
    // A command runs where its record joins runs: only `host.admin` moves it, except to a narrower place than all projects.
    if (existing.kind === 'stdio' && !(isForAll && columns) && !mayRunCommands(principal)) throw new Error(COMMAND_CHANGE_REFUSAL)
    if (columns === null) {
      const same = this.deps.store.list(scope, existing.ownerKey)
        .find((integration) => integration.id !== existing.id && integration.projectKey === undefined && integration.codebaseId === undefined && integration.name.toLowerCase() === existing.name.toLowerCase())
      if (same) throw new Error(`${same.name} is already available in all projects. Remove one of the two servers first.`)
    }
    // A command is never a profile entry (mcp-first-class.md §7.8).
    const inProfile = existing.kind !== 'stdio'
    if (inProfile && columns && isForAll) await this.deps.profile?.removing(principal, existing)
    const integration = this.deps.store.setPlace(existing.id, columns, scope)
    if (!integration) throw new Error('That integration is no longer on this host.')
    log.info('integration_moved', { integrationId: existing.id, to: columns === null ? 'all_projects' : 'projectKey' in columns ? 'project' : 'codebase' })
    this.changed(existing)
    if (inProfile) this.toProfile(principal, integration)
    return integration
  }

  /**
   * Remove the record. A command's process stops, and its saved facts go
   * (§7.7); every person's connection to it goes; the next run gives the CLI
   * its copy back (§8.5).
   */
  async remove(integration: Integration, principal: Principal): Promise<boolean> {
    await this.deps.profile?.removing(principal, integration)
    this.deps.gateway.forget(integration.id)
    cliSkipLog.forget(integration.id)
    const removed = this.deps.store.remove(integration.id, recordScopeOf(principal))
    if (!removed) return false
    this.deps.connections.removeAllFor(integration)
    void this.deps.events.broadcast('integration.changed', { integrationId: integration.id, change: 'removed' })
    return true
  }

  /**
   * A server's new address, or new authentication at its address: with
   * `choice`, the person's choice decides it as at an add; without, the auth
   * at a new address follows `authAtNewAddress`.
   */
  async changeAddress(existing: Integration, url: string, choice: IntegrationAuthChoice | undefined, principal: Principal): Promise<Integration> {
    if (!choice && url === existing.url) return existing
    const auth = choice ? await chosenAuth(url, choice, this.deps.oauth) : await authAtNewAddress(existing, url, this.deps.oauth)
    return this.changeServer(existing, url === existing.url ? { auth } : { url, auth }, principal)
  }

  private updated(existing: Integration, patch: IntegrationPatch, principal: Principal): Integration {
    const integration = this.deps.store.update(existing.id, patch, recordScopeOf(principal))
    if (!integration) throw new Error('That integration is no longer on this host.')
    return integration
  }

  /** Every tool off, a new address, or a new command can give the CLI its copy back at the next run (§8.5). */
  private changed(existing: Integration): void {
    cliSkipLog.forget(existing.id)
    void this.deps.events.broadcast('integration.changed', { integrationId: existing.id, change: 'updated' })
  }

  /** A project's file is in the repository, so each host finds it again: a project record is no profile entry (§8.4). */
  private toProfile(principal: Principal, integration: Integration): void {
    if (integration.projectKey === undefined && integration.codebaseId === undefined) void this.deps.profile?.saved(principal, integration)
  }
}

/** A `headers` server's header names as one comparable value; null for any other auth. */
function headerNamesOf(integration: Integration): string | null {
  return integration.auth.kind === 'headers' ? integration.auth.names.join('\u0000') : null
}

/**
 * Where a new or moved record is available (docs/plans/project-mcp-servers.md):
 * the root of one project on this host, or one codebase. Absent: all projects.
 */
export type NewRecordPlace = { projectRoot: string } | { codebaseId: string; codebaseName: string }

/** A place as the place keys a client read name it. */
export function newRecordPlaceOf(keys: IntegrationPlaceKeys): NewRecordPlace {
  return keys.kind === 'project' ? { projectRoot: keys.path } : { codebaseId: keys.codebaseId, codebaseName: keys.name }
}

function placeColumns(place: NewRecordPlace): IntegrationPlaceColumns {
  return 'projectRoot' in place ? projectOf(place.projectRoot) : { codebaseId: place.codebaseId, codebaseName: place.codebaseName }
}

/** The project an integration from a project's file joins (§8.4): its key, and its folder name for the row. */
function projectOf(projectRoot: string): Required<Pick<IntegrationCreateInput, 'projectKey' | 'projectName'>> {
  return { projectKey: resolveProjectKey(projectRoot), projectName: basename(projectRoot) || projectRoot }
}

/** The program and arguments of a command request: the host splits a typed line by the one rule (§7.4). Throws the reason. */
function launchOfRequest(request: Pick<IntegrationCommandCreateRequest, 'commandLine' | 'launch'>): IntegrationLaunch {
  if (request.launch) return request.launch
  const split = splitCommandLine(request.commandLine ?? '')
  if (!split.ok) throw new Error(split.reason)
  return split.launch
}

/** `env` with the names, or `none` for a command that needs no variable (§7.1). */
function commandAuth(envNames: string[]): IntegrationAuth {
  return envNames.length ? { kind: 'env', names: envNames } : { kind: 'none' }
}
