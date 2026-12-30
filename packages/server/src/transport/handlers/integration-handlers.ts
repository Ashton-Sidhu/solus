import { atlassianCliSetupRequestSchema } from '@solus/contracts/atlassian-cli'
import type { AtlassianCliSetups } from '../../integrations/atlassian-cli/atlassian-cli-setup'
import {
  integrationCatalogListRequestSchema,
  integrationConnectCancelRequestSchema,
  integrationConnectStartRequestSchema,
  integrationConnectSubmitRequestSchema,
  integrationCreateRequestSchema,
  integrationIdRequestSchema,
  integrationProbeRequestSchema,
  integrationProcessStartRequestSchema,
  integrationResourceAttachRequestSchema,
  integrationResourceListRequestSchema,
  integrationUpdateRequestSchema,
  type Integration,
  type IntegrationUpdateRequest,
  type IntegrationAuth,
  type IntegrationPlace,
  type IntegrationPlaceKeys,
  integrationPlaceSchema,
  integrationFoundAddRequestSchema,
  integrationFoundChangeRequestSchema,
  integrationDiscoverRequestSchema,
  integrationFoundListRequestSchema,
  integrationFoundTestRequestSchema,
  type IntegrationFacts,
  type IntegrationResourceLists,
} from '@solus/contracts/integration-types'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import { integrationPromptGetRequestSchema, integrationPromptListRequestSchema } from '@solus/contracts/integrations/prompts'
import { OAuthClientRequiredError } from '@solus/contracts/integrations/oauth-protocol'
import { roleOf } from '../../admission/access'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { recordScopeOf, type Principal } from '../../admission/principal'
import type { IntegrationCatalog } from '../../integrations/catalog'
import type { IntegrationConnectionStore } from '../../integrations/connection-store'
import type { IntegrationConnections } from '../../integrations/connections'
import type { IntegrationGateway } from '../../integrations/gateway'
import type { IntegrationStore } from '../../integrations/integration-store'
import type { IntegrationOAuth } from '../../integrations/oauth'
import { authAtNewAddress, newRecordPlaceOf, probeAddress, type IntegrationWrites, type IntegrationWritesDeps, type NewRecordPlace } from '../../integrations/integration-create'
import { listSkills } from '../../integrations/integration-skills'
import { errorText } from '../../integrations/upstream-session'
import { integrationPromptList, integrationPromptText } from '../../integrations/integration-prompts'
import { COMMAND_CHANGE_REFUSAL, mayRunCommands } from '../../integrations/command-admission'
import type { FoundServers } from '../../integrations/found-servers'
import { discoverMcpServers } from '../../integrations/discovery'
import type { ReachRequest, RemoteHost, RemoteHosts } from '../../execution/orchestration/remote-hosts'
import type { LocalMcpServers } from '../../integrations/local-servers'
import { assertPathInScope } from '../../data/sessions/guest-path-scope'
import { cliSkipLog } from '../../integrations/cli-skips'
import { integrationIcons } from '../../integrations/integration-icons'
import { attachResource } from '../../integrations/resource-attach'
import { resourceListsOf } from '../../integrations/resource-lists'
import { RUN_LIST_TIMEOUT_MS, integrationsForRun } from '../../integrations/integration-tools'
import { syncAllProjectServers } from '../../integrations/project-servers'
import { uploadBucketId } from './attachment-handlers'
import { createLogger } from '../../logger'
import { projectRootOf, resolveIntegrationPlace, runPlaceOf } from '../../integrations/integration-places'
import { currentPersonKey, requirePersonKey } from '../../connection-credentials/acting-scope'
import type { HostEventPublisher } from '../events/host-event-publisher'
import type { SolusServer } from '../server'

const log = createLogger('integrations', 'integration-handlers.ts')

function forReader(actor: Actor, integration: Integration, store: Pick<IntegrationStore, 'projectServerName'>): Integration {
  const role = roleOf(actor, { kind: 'integration', id: integration.id, organizationId: integration.organizationId, ownerKey: integration.ownerKey, acl: [] })
  const icon = integrationIcons.get(integration.id)
  const reader: Integration = icon ? { ...integration, role, icon } : { ...integration, role }
  if (store.projectServerName(integration.id) !== null) reader.projectServer = true
  return reader
}

function requireHostAdmin(principal: Principal): void {
  if (!mayRunCommands(principal)) throw new Error(COMMAND_CHANGE_REFUSAL)
}

async function serverAuthAfter(existing: Integration, request: Pick<IntegrationUpdateRequest, 'url' | 'scopes' | 'headerNames'>, oauth: IntegrationWritesDeps['oauth']): Promise<IntegrationAuth | undefined> {
  const { url, scopes, headerNames } = request
  let auth: IntegrationAuth | undefined
  if (url !== undefined && url !== existing.url) auth = await authAtNewAddress(existing, url, oauth)
  if (scopes !== undefined) {
    const current = auth ?? existing.auth
    if (current.kind !== 'oauth') throw new Error(`${existing.name} does not sign in with OAuth, so it takes no scopes.`)
    const { scopes: _previous, ...rest } = current
    auth = scopes ? { ...rest, scopes } : rest
  }
  if (headerNames !== undefined) {
    if ((auth ?? existing.auth).kind !== 'headers') throw new Error(`${existing.name} does not take headers.`)
    auth = { kind: 'headers', names: headerNames }
  }
  return auth
}

async function placeFor(place: IntegrationPlace, ctx: { principal: Principal }): Promise<IntegrationPlaceKeys> {
  if ('projectPath' in place) assertPathInScope('integrationUpdate', ctx.principal, place.projectPath)
  return resolveIntegrationPlace(ctx.principal, place)
}

function requireStdio(integration: Integration): void {
  if (integration.kind !== 'stdio') throw new Error(`${integration.name} is not a command.`)
}

export function registerIntegrationHandlers(server: SolusServer, deps: {
  store: IntegrationStore
  catalog: IntegrationCatalog
  gateway: IntegrationGateway
  events: HostEventPublisher
  connectionStore: IntegrationConnectionStore
  connections: IntegrationConnections
  oauth: IntegrationOAuth
  getServerInfo(): { host: string; port: number }
  writes: IntegrationWrites
  found: FoundServers
  remote?: { hosts: Pick<RemoteHosts, 'list' | 'connect' | 'connectTo'>; reachOf(principal: Principal): ReachRequest | null }
  hostLabel?(): string
  local?: Pick<LocalMcpServers, 'reachable'>
  cliSetups: AtlassianCliSetups
}): void {
  const { store, catalog, gateway, events, connectionStore, connections, oauth, writes, cliSetups } = deps
  const remoteHostFor = async (principal: Principal, hostId: string): Promise<RemoteHost> => {
    const reach = deps.remote?.reachOf(principal)
    if (!deps.remote || !reach) throw new Error('This host reaches no other host for you.')
    const remote = await deps.remote.hosts.connectTo(reach, hostId)
    if ('error' in remote) throw new Error(remote.error)
    return remote
  }
  const requireIntegration = (id: string, actor: Actor) => {
    const integration = store.get(id, recordScopeOf(actor.principal))
    if (!integration || forReader(actor, integration, store).role !== 'owner') throw new Error('That integration is no longer on this host.')
    return integration
  }

  server.register('integrationCatalogList', (args) => catalog.list(integrationCatalogListRequestSchema.parse(args[0] ?? {})))

  server.register('integrationProbe', (args) => probeAddress(integrationProbeRequestSchema.parse(args[0]).url))

  server.register('integrationList', async (_args, ctx) => {
    await syncAllProjectServers(ctx.actor)
    const integrations = store.list(recordScopeOf(ctx.principal), ownerKeyOf(ctx.actor))
    void clearClientDocumentMarks(integrations)
    return integrations.map((integration) => forReader(ctx.actor, integration, store))
  })

  server.register('integrationGet', (args, ctx) => {
    const integration = store.getOwned(integrationIdRequestSchema.parse(args[0]).id, recordScopeOf(ctx.principal), ownerKeyOf(ctx.actor))
    return integration && forReader(ctx.actor, integration, store)
  })

  server.register('integrationCreate', async (args, ctx) => {
    const request = integrationCreateRequestSchema.parse(args[0])
    const owner = ownerKeyOf(ctx.actor)
    if (owner === null) throw new Error('An integration belongs to a person, and this connection acts for none.')
    if (request.projectPath && request.projectId) throw new Error('A new server is available in one folder or one project, not both.')
    if (request.projectPath) assertPathInScope('integrationCreate', ctx.principal, request.projectPath)
    const place = request.projectId ? await resolveIntegrationPlace(ctx.principal, { projectId: request.projectId }) : null
    let integration: Integration
    if ('url' in request) {
      const urlPlace: NewRecordPlace | undefined = place ? newRecordPlaceOf(place) : request.projectPath ? { projectRoot: projectRootOf(request.projectPath) } : undefined
      integration = await writes.addServer(ctx.principal, owner, request, urlPlace)
    } else {
      requireHostAdmin(ctx.principal)
      integration = writes.addCommand(ctx.principal, owner, request, place?.kind === 'project' ? { project: { projectId: place.projectId, projectName: place.name } } : {})
    }
    writes.replaceSameName(integration, ctx.principal)
    return forReader(ctx.actor, integration, store)
  })

  server.register('integrationUpdate', async (args, ctx) => {
    const request = integrationUpdateRequestSchema.parse(args[0])
    const { id, name, url, oauthClient, disabledTools } = request
    const existing = requireIntegration(id, ctx.actor)
    if (request.inPlace) {
      const place = await placeFor(request.inPlace.place, ctx)
      const key = place.kind === 'folder' ? { folderKey: place.folderKey } : { projectId: place.projectId }
      return forReader(ctx.actor, writes.switchIn(existing, key, request.inPlace.enabled, ctx.principal), store)
    }
    if (request.availableIn) {
      const to = request.availableIn === 'all_projects' ? null : newRecordPlaceOf(await placeFor(request.availableIn, ctx))
      return forReader(ctx.actor, await writes.move(existing, to, ctx.principal), store)
    }
    if (request.idleStop !== undefined) {
      requireStdio(existing)
      return forReader(ctx.actor, writes.changeIdleStop(existing, request.idleStop, ctx.principal), store)
    }
    const commandChanged = request.launch !== undefined || request.envNames !== undefined
    const serverChanged = url !== undefined || oauthClient !== undefined || request.scopes !== undefined || request.headerNames !== undefined
    if (existing.kind === 'stdio' ? serverChanged : commandChanged) throw new Error(`${existing.name} cannot take that change: a command has a launch and names, a server an address.`)
    if (commandChanged) return forReader(ctx.actor, writes.changeCommand(existing, request, ctx.principal), store)
    let auth = await serverAuthAfter(existing, request, oauth)
    if (oauthClient !== undefined) auth = await oauth.withOwnerClient({ ...existing, auth: auth ?? existing.auth }, oauthClient)
    return forReader(ctx.actor, writes.changeServer(existing, { name, url, auth, disabledTools }, ctx.principal), store)
  })

  server.register('integrationRemove', async (args, ctx) => {
    const { id } = integrationIdRequestSchema.parse(args[0])
    const scope = recordScopeOf(ctx.principal)
    const integration = store.getOwned(id, scope, ownerKeyOf(ctx.actor))
    if (!integration) return { removed: false }
    return { removed: await writes.remove(integration, ctx.principal) }
  })

  server.register('integrationPlace', (args, ctx) => placeFor(integrationPlaceSchema.parse(args[0]), ctx))

  server.register('integrationTools', (args, ctx) => {
    const { id } = integrationIdRequestSchema.parse(args[0])
    requireIntegration(id, ctx.actor)
    return gateway.tools(id)
  })

  server.register('integrationFacts', async (args, ctx) => {
    const { id } = integrationIdRequestSchema.parse(args[0])
    const integration = requireIntegration(id, ctx.actor)
    const reachable = deps.local?.reachable(integration)
    let facts: IntegrationFacts
    try {
      facts = await gateway.facts(id)
    } catch (error) {
      if (reachable !== 'not-running') throw error
      facts = { era: null, instructions: null, capabilities: { prompts: false, resources: false, resourceSubscribe: false, tasks: false } }
    }
    const cliSkips = cliSkipLog.for(id, currentPersonKey())
    if (cliSkips.length) facts = { ...facts, cliSkips }
    return reachable ? { ...facts, reachable } : facts
  })

  server.register('integrationProcessStart', async (args, ctx) => {
    const { id, recheck } = integrationProcessStartRequestSchema.parse(args[0])
    const integration = requireIntegration(id, ctx.actor)
    requireStdio(integration)
    return gateway.startProcess(id, ctx.principal, recheck)
  })

  server.register('integrationProcessStop', async (args, ctx) => {
    const { id } = integrationIdRequestSchema.parse(args[0])
    requireStdio(requireIntegration(id, ctx.actor))
    return { stopped: await gateway.stopProcess(id) }
  })

  server.register('integrationFoundList', (args, ctx) => {
    const request = integrationFoundListRequestSchema.parse(args[0] ?? {})
    if (request.projectPath) assertPathInScope('integrationFoundList', ctx.principal, request.projectPath)
    return deps.found.list(ctx.principal, ownerKeyOf(ctx.actor), request)
  })

  server.register('integrationDiscover', (args, ctx) => {
    const request = integrationDiscoverRequestSchema.parse(args[0])
    if (request.projectPath) assertPathInScope('integrationDiscover', ctx.principal, request.projectPath)
    return discoverMcpServers({
      discoveryId: request.discoveryId,
      selfLabel: deps.hostLabel?.() ?? 'This host',
      refresh: request.refresh === true,
      local: () => deps.found.list(ctx.principal, ownerKeyOf(ctx.actor), { projectPath: request.projectPath, refresh: request.refresh }),
      hosts: deps.remote?.hosts ?? { list: async () => [], connect: () => ({ error: 'This host reaches no other host.' }) },
      reach: deps.remote?.reachOf(ctx.principal) ?? null,
      publish: (event) => void events.publish(ctx.clientId, 'integration.discovered', event),
    })
  })

  server.register('integrationFoundAdd', async (args, ctx) => {
    const request = integrationFoundAddRequestSchema.parse(args[0])
    if (request.hostId) {
      const remote = await remoteHostFor(ctx.principal, request.hostId)
      return remote.call('the add', () => remote.api.integrationFoundAdd({ foundId: request.foundId, fingerprint: request.fingerprint, useFileValues: request.useFileValues }))
    }
    if (request.projectPath) assertPathInScope('integrationFoundAdd', ctx.principal, request.projectPath)
    const owner = ownerKeyOf(ctx.actor)
    if (owner === null) throw new Error('An integration belongs to a person, and this connection acts for none.')
    const result = await deps.found.add(ctx.principal, owner, request)
    return result.kind === 'saved' ? { ...result, integration: forReader(ctx.actor, result.integration, store) } : result
  })

  server.register('integrationFoundTest', async (args, ctx) => {
    const request = integrationFoundTestRequestSchema.parse(args[0])
    if (request.hostId) {
      const remote = await remoteHostFor(ctx.principal, request.hostId)
      return remote.call('the test', () => remote.api.integrationFoundTest({ foundId: request.foundId, fingerprint: request.fingerprint }))
    }
    if (request.projectPath) assertPathInScope('integrationFoundTest', ctx.principal, request.projectPath)
    return deps.found.test(ctx.principal, request)
  })

  server.register('integrationFoundChange', async (args, ctx) => {
    const request = integrationFoundChangeRequestSchema.parse(args[0])
    if (request.hostId) {
      const remote = await remoteHostFor(ctx.principal, request.hostId)
      return remote.call('the change', () => remote.api.integrationFoundChange({ foundId: request.foundId, fingerprint: request.fingerprint, place: request.place, change: request.change }))
    }
    if (request.projectPath) assertPathInScope('integrationFoundChange', ctx.principal, request.projectPath)
    return deps.found.change(ctx.principal, request)
  })

  server.register('integrationSkillList', async (args, ctx) => {
    const place = integrationPlaceSchema.nullish().parse(args[0])
    const scope = await runPlaceOf(ctx.principal, place && 'projectPath' in place ? place.projectPath : null, place && 'projectId' in place ? place.projectId : null)
    const integrations = await integrationsForRun(deps, ctx.actor, scope)
    const personKey = currentPersonKey()
    const answers = await Promise.all(integrations.map(async (integration) => {
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error('MCP skill discovery timed out.'))
        }, RUN_LIST_TIMEOUT_MS)
      })
      try {
        const listing = gateway.withBackgroundSession({ integrationId: integration.id, personKey }, (client) => listSkills(client, integration, controller.signal))
        return await Promise.race([listing, late])
      } catch (error) {
        log.info('integration_skills_unavailable', { integrationId: integration.id, error: errorText(error) })
        return []
      } finally {
        clearTimeout(timer)
      }
    }))
    return answers.flat()
  })

  server.register('integrationPromptList', (args, ctx) => {
    const { projectPath, projectId } = integrationPromptListRequestSchema.parse(args[0] ?? {})
    return integrationPromptList(gateway, ctx.actor, projectPath, projectId)
  })

  server.register('integrationPromptGet', (args, ctx) => {
    const request = integrationPromptGetRequestSchema.parse(args[0])
    return integrationPromptText(gateway, ctx.actor, requireIntegration(request.integrationId, ctx.actor), request)
  })

  server.register('integrationResourceList', async (args, ctx): Promise<IntegrationResourceLists> => {
    const request = integrationResourceListRequestSchema.parse(args[0] ?? {})
    const integrations = request.integrationId ? [requireIntegration(request.integrationId, ctx.actor)] : await integrationsForRun(deps, ctx.actor, await runPlaceOf(ctx.principal, request.projectPath, request.projectId))
    const personKey = currentPersonKey()
    const answers = await Promise.all(integrations.map(async (integration) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), RUN_LIST_TIMEOUT_MS) })
      try {
        const lists = await Promise.race([gateway.resourcesFor(integration.id, personKey, null), late])
        return lists && resourceListsOf(integration.id, lists)
      } catch (error) {
        log.info('integration_resources_unavailable', { integrationId: integration.id, error: error instanceof Error ? error.message : String(error) })
        return null
      } finally {
        clearTimeout(timer)
      }
    }))
    return {
      resources: answers.flatMap((answer) => answer?.resources ?? []),
      templates: answers.flatMap((answer) => answer?.templates ?? []),
    }
  })

  server.register('integrationResourceAttach', async (args, ctx) => {
    const [ipc, raw] = args
    const bucketId = uploadBucketId(ipc)
    if (!bucketId) throw new Error('A conversation is required to attach a resource.')
    const request = integrationResourceAttachRequestSchema.parse(raw)
    const integration = requireIntegration(request.integrationId, ctx.actor)
    return attachResource({ gateway, integration, request, starter: ctx.principal, bucketId, sessionId: ipc?.session?.sessionId || undefined })
  })

  server.register('integrationConnectionList', () => {
    const personKey = currentPersonKey()
    return personKey === null ? [] : connectionStore.list(personKey)
  })

  async function needsOwnerClient(integration: Integration): Promise<void> {
    if (integration.auth.kind !== 'oauth' || integration.auth.registration === 'client-required') return
    const awaitsClientDocument = integration.auth.registration === 'metadata-document' && !(await oauth.clientDocumentConfirmed())
    const auth: IntegrationAuth = { ...integration.auth, registration: 'client-required' }
    if (awaitsClientDocument) auth.awaitsClientDocument = true
    store.update(integration.id, { auth }, integration.organizationId)
    log.info('integration_registration_refused', { integrationId: integration.id, awaitsClientDocument })
    void events.broadcast('integration.changed', { integrationId: integration.id, change: 'updated' })
  }

  async function clearClientDocumentMarks(integrations: Integration[]): Promise<void> {
    const marked = integrations.filter((integration) => integration.auth.kind === 'oauth' && integration.auth.awaitsClientDocument)
    if (marked.length === 0 || !(await oauth.clientDocumentConfirmed())) return
    for (const integration of marked) {
      if (integration.auth.kind !== 'oauth') continue
      const { awaitsClientDocument: _cleared, ...auth } = integration.auth
      store.update(integration.id, { auth: { ...auth, registration: 'metadata-document' } }, integration.organizationId)
      log.info('integration_client_document_confirmed', { integrationId: integration.id })
      void events.broadcast('integration.changed', { integrationId: integration.id, change: 'updated' })
    }
  }

  server.register('integrationConnectStart', async (args, ctx) => {
    const request = integrationConnectStartRequestSchema.parse(args[0])
    const integration = requireIntegration(request.id, ctx.actor)
    const user = requirePersonKey()
    switch (integration.auth.kind) {
      case 'none':
        return { kind: 'connected' as const, connection: connections.connectAnonymous(integration, user) }
      case 'cli':
        return { kind: 'cli' as const, integrationId: integration.id }
      case 'bearer':
        return { kind: 'token' as const, integrationId: integration.id }
      case 'env':
      case 'headers':
        return { kind: 'env' as const, integrationId: integration.id, names: connections.valueNamesToEnter(integration, user) }
      case 'oauth': {
        if (new IntegrationSignIn(integration).usesSolusGithub) {
          return { kind: 'connected' as const, connection: await connections.connectFirstParty(integration, user) }
        }
        const { host, port } = deps.getServerInfo()
        try {
          return await oauth.start(integration, { callbackBaseUrl: request.callbackBaseUrl, fallbackHost: host, fallbackPort: port })
        } catch (error) {
          if (error instanceof OAuthClientRequiredError) await needsOwnerClient(integration)
          throw error
        }
      }
    }
  })

  server.register('integrationConnectSubmit', async (args, ctx) => {
    const request = integrationConnectSubmitRequestSchema.parse(args[0])
    if (request.flowId !== undefined) {
      if (request.value === undefined) throw new Error('Give the address the browser ended on.')
      await oauth.submitRedirect(request.flowId, request.value)
    } else if (request.id !== undefined) {
      const integration = requireIntegration(request.id, ctx.actor)
      if (request.values !== undefined && integration.auth.kind === 'headers') await connections.submitHeaders(integration, requirePersonKey(), request.values)
      else if (request.values !== undefined) connections.submitEnvironment(integration, requirePersonKey(), request.values)
      else if (request.value !== undefined) await connections.submitKey(integration, requirePersonKey(), request.value)
    }
    return { submitted: true as const }
  })

  server.register('integrationConnectCancel', (args) => ({ cancelled: oauth.cancel(integrationConnectCancelRequestSchema.parse(args[0]).flowId) }))

  server.register('integrationCliSetup', async (args, ctx) => {
    const request = atlassianCliSetupRequestSchema.parse(args[0])
    const integration = requireIntegration(request.id, ctx.actor)
    if (integration.auth.kind !== 'cli') throw new Error(`${integration.name} is not set up in steps.`)
    const user = requirePersonKey()
    switch (request.action) {
      case 'read':
        void cliSetups.checkForUpdate()
        break
      case 'install':
        void cliSetups.install(user)
        break
      case 'sign-in':
        await cliSetups.signIn(user)
        break
      case 'cancel':
        cliSetups.cancel(user)
        break
      case 'reload-sites':
        await cliSetups.reloadSites(user)
        break
      case 'api-token':
        await cliSetups.submitApiToken(user, { email: request.email, token: request.token, site: request.site })
        break
      case 'choose-site':
        cliSetups.chooseSite(user, request.cloudId)
        break
      case 'rovo-commands':
        cliSetups.setRovoCommands(user, request.enabled)
        break
    }
    return cliSetups.read(user)
  })

  server.register('integrationDisconnect', async (args, ctx) => {
    const { id } = integrationIdRequestSchema.parse(args[0])
    return { disconnected: await connections.disconnect(requireIntegration(id, ctx.actor), requirePersonKey()) }
  })
}
