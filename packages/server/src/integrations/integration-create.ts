import { integrationSlug, solusServerIdOf, type Integration, type IntegrationAuth, type IntegrationAuthChoice, type IntegrationCommandCreateRequest, type IntegrationIdleStop, type IntegrationOAuthClientInput, type IntegrationLaunch, type IntegrationProbeResult, type IntegrationProbeUndeterminedReason, type IntegrationPlaceKeys, type IntegrationUpdateRequest, type IntegrationUrlCreateRequest } from '@solus/contracts/integration-types'
import { basename } from 'node:path'
import { splitCommandLine } from '@solus/contracts/integrations/command-line'
import { isSameAddressOrigin } from '@solus/contracts/integrations/project-server'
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

const UNDETERMINED_MESSAGES = {
  unavailable: 'The server is unavailable right now. Try again later.',
  unreachable: 'Solus could not reach the server.',
  timeout: 'The server did not answer in time.',
  redirected: 'The server redirected the request. Use the address it redirects to.',
  refused: 'The server refused the request.',
  not_mcp: 'The address did not answer as an MCP server.',
  initialize_error: 'The server refused to start an MCP session.',
  tools_error: 'The server did not list its tools.',
  oauth_unusable: 'The server advertises a sign-in that Solus cannot use.',
} satisfies Record<IntegrationProbeUndeterminedReason, string>

export class IntegrationProbeRefusedError extends Error {
  constructor(readonly reason: IntegrationProbeUndeterminedReason) {
    super(UNDETERMINED_MESSAGES[reason])
    this.name = 'IntegrationProbeRefusedError'
  }
}

export function probeAddress(url: string): Promise<IntegrationProbeResult> {
  const googleAuth = googleWorkspaceAuth(url)
  if (googleAuth) return Promise.resolve({ outcome: 'oauth', auth: googleAuth, signals: [] })
  return solusServerIdOf(url) ? Promise.resolve(probeSolusServer(url)) : probeMcpServer(url, { allowLoopback: true })
}

export async function probeForWrite(url: string, headers?: Extract<IntegrationAuth, { kind: 'headers' }>) {
  const probe = await probeAddress(url)
  if (headers) {
    foundAuth(headers, probe)
    return { auth: headers }
  }
  if (probe.outcome === 'undetermined') throw new IntegrationProbeRefusedError(probe.reason)
  return probe
}

const NOT_REACHED = new Set<IntegrationProbeUndeterminedReason>(['unreachable', 'timeout', 'redirected', 'unavailable'])

const NO_OAUTH_MESSAGE = 'The server does not offer an OAuth sign-in. Choose another authentication.'

export async function chosenAuth(url: string, choice: IntegrationAuthChoice, oauth: IntegrationWritesDeps['oauth']): Promise<IntegrationAuth> {
  if (isCliServerAddress(url)) return { kind: 'cli' }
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

function foundAuth(choice: IntegrationAuthChoice, probe: IntegrationProbeResult): IntegrationAuth | null {
  if (probe.outcome !== 'undetermined') return probe.auth
  const reached = !NOT_REACHED.has(probe.reason) && probe.signals.some((signal) => signal.kind === 'request')
  if (choice.kind === 'automatic' || choice.kind === 'oauth' || !reached) throw new IntegrationProbeRefusedError(probe.reason)
  return null
}

async function oauthOf(url: string, found: IntegrationAuth | null, oauth: IntegrationWritesDeps['oauth']): Promise<IntegrationAuth> {
  if (found?.kind === 'oauth') return found
  if (found?.kind !== 'none' || !found.oauth) throw new Error(NO_OAUTH_MESSAGE)
  try {
    return await oauth.oauthAuthAt(url, found.oauth.discover)
  } catch (error) {
    throw new Error(error instanceof OAuthSignInError ? error.message : NO_OAUTH_MESSAGE, { cause: error })
  }
}

export async function authAtNewAddress(existing: Integration, url: string, oauth: IntegrationWritesDeps['oauth']): Promise<IntegrationAuth> {
  const auth = existing.auth.kind === 'headers' ? await chosenAuth(url, existing.auth, oauth) : (await probeForWrite(url)).auth
  if (auth.kind === 'oauth' && existing.auth.kind === 'oauth' && existing.auth.scopes) auth.scopes = existing.auth.scopes
  return auth
}

export interface IntegrationWritesDeps {
  store: IntegrationStore
  events: HostEventPublisher
  profile?: {
    saved(principal: Principal, integration: Integration): Promise<void>
    removing(principal: Principal, integration: Integration): Promise<void>
  }
  gateway: Pick<IntegrationGateway, 'forget' | 'invalidate' | 'idleStopChanged'>
  connections: Pick<IntegrationConnections, 'removeAllFor' | 'valueNamesChanged'>
  oauth: Pick<IntegrationOAuth, 'oauthAuthAt' | 'withOwnerClient' | 'registerAhead'>
}

export class IntegrationWrites {
  constructor(private readonly deps: IntegrationWritesDeps) {}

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
      await this.deps.oauth.registerAhead(integration)
      integration = this.deps.store.get(integration.id, integration.organizationId) ?? integration
    }
    log.info('integration_server_added', { integrationId: integration.id, choice: choice.kind, auth: auth.kind, client: client !== undefined })
    void this.deps.events.broadcast('integration.changed', { integrationId: integration.id, change: 'created' })
    this.toProfile(principal, integration)
    return integration
  }

  private async withClient(integration: Integration, client: IntegrationOAuthClientInput): Promise<Integration> {
    try {
      const auth = await this.deps.oauth.withOwnerClient(integration, client)
      return this.deps.store.update(integration.id, { auth }, integration.organizationId) ?? integration
    } catch (error) {
      this.deps.store.remove(integration.id, integration.organizationId)
      throw error
    }
  }

  addCommand(principal: Principal, owner: string, request: IntegrationCommandCreateRequest, options: { hostReferences?: HostCredentialReference[]; project?: { projectId: string; projectName: string } } = {}): Integration {
    const { hostReferences, project } = options
    if (hostReferences?.length && !mayRunCommands(principal)) throw new Error(HOST_REFERENCE_REFUSAL)
    const launch: IntegrationLaunch = { ...launchOfRequest(request) }
    const projectRoot = request.projectPath ? resolveProjectRoot(resolveHomePath(request.projectPath)) : null
    launch.cwd ??= projectRoot ?? undefined
    if (launch.cwd === undefined) delete launch.cwd
    const input: IntegrationCreateInput = { name: request.name, url: stdioServerAddress(launch), slug: integrationSlug(request.slug ?? request.name), auth: commandAuth(request.envNames), launch, hostReferences }
    if (projectRoot) Object.assign(input, folderFieldsOf(projectRoot))
    else if (project) Object.assign(input, project)
    const integration = this.deps.store.create(input, organizationForNew(principal), owner)
    log.info('integration_command_added', { integrationId: integration.id, envNames: request.envNames.length, project: projectRoot !== null })
    void this.deps.events.broadcast('integration.changed', { integrationId: integration.id, change: 'created' })
    return integration
  }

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
    if (request.envNames) this.deps.connections.valueNamesChanged(existing, integration)
    this.changed(existing)
    return integration
  }

  changeIdleStop(existing: Integration, idleStop: IntegrationIdleStop, principal: Principal): Integration {
    if (!mayRunCommands(principal)) throw new Error(COMMAND_CHANGE_REFUSAL)
    const integration = this.updated(existing, { idleStop }, principal)
    this.deps.gateway.idleStopChanged(existing.id)
    log.info('integration_idle_stop_changed', { integrationId: existing.id, idleStop })
    void this.deps.events.broadcast('integration.changed', { integrationId: existing.id, change: 'updated' })
    return integration
  }

  changeServer(existing: Integration, patch: Pick<IntegrationPatch, 'name' | 'url' | 'auth' | 'disabledTools' | 'hostReferences'>, principal: Principal): Integration {
    if (patch.hostReferences?.length && !mayRunCommands(principal)) throw new Error(HOST_REFERENCE_REFUSAL)
    const integration = this.updated(existing, patch, principal)
    if (patch.name !== undefined || patch.url !== undefined || patch.auth !== undefined) this.deps.gateway.invalidate(existing.id)
    if (headerNamesOf(existing) !== headerNamesOf(integration)) {
      if (isSameAddressOrigin(existing.url, integration.url)) this.deps.connections.valueNamesChanged(existing, integration)
      else this.deps.connections.removeAllFor(existing)
    }
    this.changed(existing)
    this.toProfile(principal, integration)
    return integration
  }

  switchIn(existing: Integration, place: { folderKey: string } | { projectId: string }, enabled: boolean, principal: Principal): Integration {
    const integration = this.deps.store.setOffIn(existing.id, place, !enabled, recordScopeOf(principal))
    if (!integration) throw new Error('That integration is no longer on this host.')
    this.changed(existing)
    return integration
  }

  replaceSameName(projectServer: Integration, principal: Principal): Integration | null {
    const folderKey = projectServer.folderKey
    if (folderKey === undefined) return null
    const same = this.deps.store.list(recordScopeOf(principal), projectServer.ownerKey)
      .find((integration) => integration.folderKey === undefined && integration.name.toLowerCase() === projectServer.name.toLowerCase())
    if (!same || (same.offInFolders ?? []).includes(folderKey)) return null
    return this.switchIn(same, { folderKey }, false, principal)
  }

  async move(existing: Integration, to: NewRecordPlace | null, principal: Principal): Promise<Integration> {
    const scope = recordScopeOf(principal)
    const isForAll = existing.folderKey === undefined && existing.projectId === undefined
    const columns = to ? placeColumns(to) : null
    if (columns === null ? isForAll : 'folderKey' in columns ? columns.folderKey === existing.folderKey : columns.projectId === existing.projectId) return existing
    if (existing.kind === 'stdio' && !(isForAll && columns) && !mayRunCommands(principal)) throw new Error(COMMAND_CHANGE_REFUSAL)
    if (columns === null) {
      const same = this.deps.store.list(scope, existing.ownerKey)
        .find((integration) => integration.id !== existing.id && integration.folderKey === undefined && integration.projectId === undefined && integration.name.toLowerCase() === existing.name.toLowerCase())
      if (same) throw new Error(`${same.name} is already available in all projects. Remove one of the two servers first.`)
    }
    const inProfile = existing.kind !== 'stdio'
    if (inProfile && columns && isForAll) await this.deps.profile?.removing(principal, existing)
    const integration = this.deps.store.setPlace(existing.id, columns, scope)
    if (!integration) throw new Error('That integration is no longer on this host.')
    log.info('integration_moved', { integrationId: existing.id, to: columns === null ? 'all_projects' : 'folderKey' in columns ? 'folder' : 'project' })
    this.changed(existing)
    if (inProfile) this.toProfile(principal, integration)
    return integration
  }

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

  async changeAddress(existing: Integration, url: string, choice: IntegrationAuthChoice | undefined, principal: Principal): Promise<Integration> {
    if (!choice && url === existing.url) return existing
    const auth = choice ? await chosenAuth(url, choice, this.deps.oauth) : await authAtNewAddress(existing, url, this.deps.oauth)
    return this.changeServer(existing, url === existing.url ? { auth } : { url, auth }, principal)
  }

  async changeProjectAddress(existing: Integration, url: string, choice: IntegrationAuthChoice | undefined, principal: Principal): Promise<Integration> {
    const integration = await this.changeAddress(existing, url, choice, principal)
    // A different person can edit the project, so secrets saved for one server must not go to another.
    if (!isSameAddressOrigin(existing.url, url)) this.deps.connections.removeAllFor(existing)
    return integration
  }

  private updated(existing: Integration, patch: IntegrationPatch, principal: Principal): Integration {
    const integration = this.deps.store.update(existing.id, patch, recordScopeOf(principal))
    if (!integration) throw new Error('That integration is no longer on this host.')
    return integration
  }

  private changed(existing: Integration): void {
    cliSkipLog.forget(existing.id)
    void this.deps.events.broadcast('integration.changed', { integrationId: existing.id, change: 'updated' })
  }

  private toProfile(principal: Principal, integration: Integration): void {
    if (integration.folderKey === undefined && integration.projectId === undefined) void this.deps.profile?.saved(principal, integration)
  }
}

function headerNamesOf(integration: Integration): string | null {
  return integration.auth.kind === 'headers' ? integration.auth.names.join('\u0000') : null
}

export type NewRecordPlace = { projectRoot: string } | { projectId: string; projectName: string }

export function newRecordPlaceOf(keys: IntegrationPlaceKeys): NewRecordPlace {
  return keys.kind === 'folder' ? { projectRoot: keys.path } : { projectId: keys.projectId, projectName: keys.name }
}

function placeColumns(place: NewRecordPlace): IntegrationPlaceColumns {
  return 'projectRoot' in place ? folderFieldsOf(place.projectRoot) : { projectId: place.projectId, projectName: place.projectName }
}

function folderFieldsOf(projectRoot: string): Required<Pick<IntegrationCreateInput, 'folderKey' | 'folderName'>> {
  return { folderKey: resolveProjectKey(projectRoot), folderName: basename(projectRoot) || projectRoot }
}

function launchOfRequest(request: Pick<IntegrationCommandCreateRequest, 'commandLine' | 'launch'>): IntegrationLaunch {
  if (request.launch) return request.launch
  const split = splitCommandLine(request.commandLine ?? '')
  if (!split.ok) throw new Error(split.reason)
  return split.launch
}

function commandAuth(envNames: string[]): IntegrationAuth {
  return envNames.length ? { kind: 'env', names: envNames } : { kind: 'none' }
}
