import type { Permission } from '@solus/contracts/permissions'
import type { PrArtifact, PrArtifactContent, PrArtifactPublished, PrWorkArtifact } from '@solus/contracts/pr-artifacts'
import type { PrRef } from '@solus/contracts/providers'
import { HostQuery } from '../../lib/host-query'
import type { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'
import { connectedHost, type PullRequestDirectory, type PullRequestRef, type PullRequestTarget } from './pull-request-directory'

export interface PullRequestArtifactTarget extends PullRequestTarget {
  artifactNumber: number
}

export interface PullRequestArtifactsDeps {
  connectionFor: (hostId: string) => HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope: () => string
  may: (hostId: string, permission: Permission) => boolean
  directory: Pick<PullRequestDirectory, 'prRef'>
}

export class PullRequestArtifacts {
  readonly lists: HostQuery<PullRequestTarget, PrArtifact[]>
  readonly bodies: HostQuery<PullRequestArtifactTarget, PrArtifactContent>

  constructor(private readonly deps: PullRequestArtifactsDeps) {
    const shared = { connectionFor: deps.connectionFor, connectionChanges: deps.connectionChanges, scope: deps.scope }
    this.lists = new HostQuery({
      ...shared,
      read: async (connection, target) =>
        newestFirst(await connection.api.prListArtifacts(await deps.directory.prRef({ hostId: connection.hostId, ...target }, connection))),
    })
    this.bodies = new HostQuery({
      ...shared,
      read: async (connection, { artifactNumber, ...target }) =>
        connection.api.prReadArtifact(await deps.directory.prRef({ hostId: connection.hostId, ...target }, connection), artifactNumber),
    })
  }

  listKey(ref: PullRequestRef): string {
    return this.lists.key(ref.hostId, { projectPath: ref.projectPath, number: ref.number })
  }

  bodyKey(ref: PullRequestRef, artifactNumber: number): string {
    return this.bodies.key(ref.hostId, { projectPath: ref.projectPath, number: ref.number, artifactNumber })
  }

  refresh(ref: PullRequestRef): Promise<void> {
    const key = this.listKey(ref)
    if (this.lists.stateOf(key).kind === 'idle') return Promise.resolve()
    this.bodies.invalidate(ref.hostId, (target) => target.projectPath === ref.projectPath && target.number === ref.number)
    return this.lists.refresh(key)
  }

  async delete(ref: PullRequestRef, name: string): Promise<void> {
    await this.write(ref, (api, pr) => api.prDeleteArtifact(pr, name))
    await this.lists.refresh(this.listKey(ref))
  }

  async publishWork(ref: PullRequestRef, work: PrWorkArtifact): Promise<PrArtifactPublished> {
    const published = await this.write(ref, (api, pr) => api.prPublishWorkArtifact(pr, work))
    this.lists.invalidate(ref.hostId)
    this.bodies.invalidate(ref.hostId)
    return published
  }

  forgetHost(hostId: string): void {
    this.lists.forgetHost(hostId)
    this.bodies.forgetHost(hostId)
  }

  forgetScope(): void {
    this.lists.forgetScope()
    this.bodies.forgetScope()
  }

  private async write<T>(ref: PullRequestRef, run: (api: HostConnection['api'], pr: PrRef) => Promise<T>): Promise<T> {
    const connection = connectedHost(this.deps.connectionFor(ref.hostId))
    if (!this.deps.may(ref.hostId, 'host.git.write')) throw new Error('This connection cannot change pull requests.')
    const pr = await this.deps.directory.prRef(ref, connection)
    if (this.deps.connectionFor(ref.hostId) !== connection) throw new Error('The connection to this host changed. Try again.')
    return run(connection.api, pr)
  }
}

function newestFirst(artifacts: PrArtifact[]): PrArtifact[] {
  const time = (artifact: PrArtifact) => (artifact.updatedAt ? Date.parse(artifact.updatedAt) : 0)
  return artifacts.sort((a, b) => time(b) - time(a))
}
