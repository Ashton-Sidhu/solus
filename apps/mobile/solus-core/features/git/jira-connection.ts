import type { AtlassianApiTokenInput, AtlassianStatus } from '@solus/contracts/atlassian'
import type { Permission } from '@solus/contracts/permissions'
import { HostQuery } from '../../lib/host-query'
import type { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'

export interface JiraConnectionStatus extends AtlassianStatus {
  accountConnectionsUrl?: string
}

export interface JiraConnectionDeps {
  connectionFor(hostId: string): HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope(): string
  resumed?: Pick<Listeners, 'subscribe'>
  may(hostId: string, permission: Permission): boolean
}

export class JiraConnection {
  readonly status: HostQuery<null, JiraConnectionStatus>
  private readonly writes = new Map<string, Promise<void>>()

  constructor(private readonly deps: JiraConnectionDeps) {
    this.status = new HostQuery<null, JiraConnectionStatus>({
      connectionFor: deps.connectionFor,
      connectionChanges: deps.connectionChanges,
      scope: deps.scope,
      resumed: deps.resumed,
      staleTimeMs: 0,
      read: async ({ api }) => {
        const [status, info] = await Promise.all([api.atlassianStatus(), api.connectionsGetServerInfo().catch(() => null)])
        return { ...status, accountConnectionsUrl: info?.accountConnectionsUrl }
      },
      follow: (connection, changed) => connection.events.subscribe('atlassian.oauthCompleted', () => changed()),
    })
  }

  startSignIn(hostId: string): Promise<string> {
    return this.write(hostId, async (connection) => {
      const flow = await connection.api.atlassianStartOAuth()
      if (!flow.ok) throw new Error(flow.error)
      return flow.authUrl
    })
  }

  connectWithApiToken(hostId: string, input: AtlassianApiTokenInput): Promise<void> {
    return this.write(hostId, async (connection) => {
      const result = await connection.api.atlassianConnectApiToken(input)
      if (!result.ok) throw new Error(result.error)
    })
  }

  disconnect(hostId: string): Promise<void> {
    return this.write(hostId, (connection) => connection.api.atlassianDisconnect())
  }

  forgetHost(hostId: string): void {
    this.status.forgetHost(hostId)
  }

  forgetScope(): void {
    this.status.forgetScope()
  }

  private write<T>(hostId: string, run: (connection: HostConnection) => Promise<T>): Promise<T> {
    const done = (this.writes.get(hostId) ?? Promise.resolve()).then(async () => {
      const connection = this.deps.connectionFor(hostId)
      if (connection?.state.readiness !== 'ready') throw new Error('This host cannot be reached now.')
      if (!this.deps.may(hostId, 'host.admin.connections')) throw new Error('This connection cannot change the Jira connection.')
      try {
        return await run(connection)
      } finally {
        this.status.invalidate(hostId)
      }
    })
    const tail: Promise<void> = done.then(() => {}, () => {}).then(() => {
      if (this.writes.get(hostId) === tail) this.writes.delete(hostId)
    })
    this.writes.set(hostId, tail)
    return done
  }
}
