import { keepEqual } from '@solus/client-core/keep-equal'
import { ATLASSIAN_CLI_SERVER_ADDRESS, type AtlassianCliSetup, type AtlassianCliSetupRequest } from '@solus/contracts/atlassian-cli'
import type { Integration } from '@solus/contracts/integration-types'
import type { Permission } from '@solus/contracts/permissions'
import { HostQuery, shownValue } from '../../lib/host-query'
import { settle } from '../../lib/settle'
import type { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'

export interface AtlassianCliServer {
  readonly integration: Integration | null
  readonly setup: AtlassianCliSetup | null
  readonly generation: number
}

type WithoutId<Request> = Request extends { id: string } ? Omit<Request, 'id'> : never
export type AtlassianCliAction = Exclude<WithoutId<AtlassianCliSetupRequest>, { action: 'read' }>

export interface AtlassianCliConnectionDeps {
  connectionFor(hostId: string): HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope(): string
  resumed?: Pick<Listeners, 'subscribe'>
  may(hostId: string, permission: Permission): boolean
}

export function isAtlassianCliServer(integration: Pick<Integration, 'url'>): boolean {
  return integration.url === ATLASSIAN_CLI_SERVER_ADDRESS
}

export function newestSetup(held: AtlassianCliSetup | null, next: AtlassianCliSetup | null): AtlassianCliSetup | null {
  if (!held || !next) return next ?? held
  return next.revision >= held.revision ? next : held
}

function withNewestSetup(next: AtlassianCliServer, shown: AtlassianCliServer): AtlassianCliServer {
  if (!next.integration || next.generation !== shown.generation || next.integration.id !== shown.integration?.id) return next
  return { ...next, setup: newestSetup(shown.setup, next.setup) }
}

export class AtlassianCliConnection {
  readonly server: HostQuery<null, AtlassianCliServer>
  private readonly writes = new Map<string, Promise<void>>()

  constructor(private readonly deps: AtlassianCliConnectionDeps) {
    this.server = new HostQuery<null, AtlassianCliServer>({
      connectionFor: deps.connectionFor,
      connectionChanges: deps.connectionChanges,
      scope: deps.scope,
      ...(deps.resumed ? { resumed: deps.resumed } : {}),
      staleTimeMs: 0,
      read: async (connection) => {
        const generation = connection.state.sessionGeneration
        const integration = (await connection.api.integrationList()).find(isAtlassianCliServer) ?? null
        const setup = integration ? await connection.api.integrationCliSetup({ id: integration.id, action: 'read' }) : null
        return { integration, setup, generation }
      },
      retain: (next, shown) => keepEqual(withNewestSetup(next, shown), shown),
      follow: (connection, changed) => {
        const stopServers = connection.events.subscribe('integration.changed', () => changed())
        const stopSetup = connection.events.subscribe('integration.cliSetupChanged', (event) => this.keepSetup(connection, event.setup))
        return () => {
          stopServers()
          stopSetup()
        }
      },
    })
  }

  add(hostId: string): Promise<void> {
    return this.change(hostId, async (connection) => {
      const integration = await connection.api.integrationCreate({ name: 'Atlassian', url: ATLASSIAN_CLI_SERVER_ADDRESS })
      const setup = await connection.api.integrationCliSetup({ id: integration.id, action: 'install' })
      return { integration, setup, generation: connection.state.sessionGeneration }
    })
  }

  send(hostId: string, action: AtlassianCliAction): Promise<void> {
    return this.write(hostId, async (connection) => {
      const integration = this.integrationOf(hostId)
      if (!integration) throw new Error('Add the Atlassian CLI first.')
      this.keepSetup(connection, await connection.api.integrationCliSetup({ ...action, id: integration.id }))
    })
  }

  signOut(hostId: string): Promise<void> {
    return this.change(hostId, async (connection) => {
      const integration = this.integrationOf(hostId)
      if (integration) await connection.api.integrationDisconnect({ id: integration.id })
      return null
    })
  }

  remove(hostId: string): Promise<void> {
    return this.change(hostId, async (connection) => {
      const integration = this.integrationOf(hostId)
      if (!integration) return null
      await connection.api.integrationRemove({ id: integration.id })
      return { integration: null, setup: null, generation: connection.state.sessionGeneration }
    })
  }

  forgetHost(hostId: string): void {
    this.server.forgetHost(hostId)
  }

  forgetScope(): void {
    this.server.forgetScope()
  }

  private integrationOf(hostId: string): Integration | null {
    return shownValue(this.server.stateOf(this.server.key(hostId, null)))?.integration ?? null
  }

  private keepSetup(connection: HostConnection, setup: AtlassianCliSetup): void {
    this.server.patchHost(connection.hostId, (server) => {
      if (!server.integration || server.generation !== connection.state.sessionGeneration) return server
      const newest = newestSetup(server.setup, setup)
      return newest === server.setup ? server : { ...server, setup: newest }
    })
  }

  private async change(hostId: string, run: (connection: HostConnection) => Promise<AtlassianCliServer | null>): Promise<void> {
    const result = await settle(() => this.write(hostId, run))
    this.server.invalidate(hostId)
    if (!result.ok) throw result.error
    const answered = result.value
    if (answered) this.server.patch(this.server.key(hostId, null), () => answered)
  }

  private write<T>(hostId: string, run: (connection: HostConnection) => Promise<T>): Promise<T> {
    const done = (this.writes.get(hostId) ?? Promise.resolve()).then(async () => {
      const connection = this.deps.connectionFor(hostId)
      if (connection?.state.readiness !== 'ready') throw new Error('This host cannot be reached now.')
      const scope = this.deps.scope()
      const isAllowed = () => this.deps.scope() === scope && this.deps.connectionFor(hostId) === connection && this.deps.may(hostId, 'host.use')
      if (!isAllowed()) throw new Error('This connection cannot change the Atlassian CLI.')
      const result = await run(connection)
      if (!isAllowed()) throw new Error('This connection can no longer make this change.')
      return result
    })
    const tail: Promise<void> = done.then(() => {}, () => {}).then(() => {
      if (this.writes.get(hostId) === tail) this.writes.delete(hostId)
    })
    this.writes.set(hostId, tail)
    return done
  }
}
