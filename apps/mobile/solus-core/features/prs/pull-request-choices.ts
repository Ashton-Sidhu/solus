import type { Permission } from '@solus/contracts/permissions'
import type { LinkedSession } from '@solus/contracts/linked-sessions'
import type { PrLabel, PrReviewerCandidate } from '@solus/contracts/providers'
import { HostQuery } from '../../lib/host-query'
import type { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'
import type { PullRequestDirectory, PullRequestRef, PullRequestTarget } from './pull-request-directory'


export interface PullRequestChoicesDeps {
  connectionFor(hostId: string): HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope(): string
  resumed?: Pick<Listeners, 'subscribe'>
  may(hostId: string, permission: Permission): boolean
  directory: PullRequestDirectory
}

export class PullRequestChoices {
  readonly labels: HostQuery<PullRequestTarget, PrLabel[]>
  readonly reviewers: HostQuery<PullRequestTarget, PrReviewerCandidate[]>
  readonly sessions: HostQuery<{ readonly url: string }, LinkedSession[]>

  constructor(deps: PullRequestChoicesDeps) {
    const { connectionFor, connectionChanges, scope, resumed, directory } = deps
    const pullRequest = async (connection: HostConnection, input: PullRequestTarget) => {
      if (!deps.may(connection.hostId, 'host.use')) throw new Error('This connection cannot read pull requests.')
      return directory.prRef({ hostId: connection.hostId, ...input }, connection)
    }
    this.labels = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      staleTimeMs: 300_000,
      read: async (connection, input) => connection.api.prListLabelCandidates(await pullRequest(connection, input)),
    })
    this.reviewers = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      staleTimeMs: 300_000,
      read: async (connection, input) => connection.api.prListReviewerCandidates(await pullRequest(connection, input)),
    })
    this.sessions = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      ...(resumed ? { resumed } : {}),
      follow: (connection, changed) => {
        const stops = [
          connection.events.subscribe('session.pullRequestsChanged', () => changed()),
          connection.events.subscribe('session.viewChanged', () => changed()),
          connection.events.subscribe('share.changed', () => changed()),
          connection.events.subscribe('session.titleChanged', () => changed()),
          connection.events.subscribe('session.stateChanged', () => changed()),
        ]
        return () => { for (const stop of stops) stop() }
      },
      read: (connection, input) => connection.api.linkedSessions({ kind: 'pull-request', url: input.url }),
    })
  }

  targetKey(ref: PullRequestRef): string {
    return this.labels.key(ref.hostId, { projectPath: ref.projectPath, number: ref.number })
  }

  forgetHost(hostId: string): void {
    this.labels.forgetHost(hostId)
    this.reviewers.forgetHost(hostId)
    this.sessions.forgetHost(hostId)
  }

  forgetScope(): void {
    this.labels.forgetScope()
    this.reviewers.forgetScope()
    this.sessions.forgetScope()
  }
}
