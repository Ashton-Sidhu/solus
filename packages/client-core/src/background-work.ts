import { isSessionBusyStatus, type SessionStatus } from '@solus/contracts/types'
import type { RunningServer } from '@solus/contracts/running-servers'
import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'

export function showsBackgroundWork(status: SessionStatus, backgroundWorkRunning: boolean): boolean {
  return status === 'background' || (backgroundWorkRunning && !isSessionBusyStatus(status))
}

export function backgroundWorkIsServers(
  isAwaited: boolean,
  tasks: readonly { kind?: string }[] | undefined,
  agentServerCount: number,
): boolean {
  if (isAwaited || !tasks?.length) return false
  return tasks.every((task) => task.kind === 'command') && agentServerCount >= tasks.length
}

export function agentServersOf<Server extends Pick<RunningServer, 'startedBy'>>(servers: readonly Server[], sessionId: string): Server[] {
  return servers.filter((server) => server.startedBy.kind === 'agent' && server.startedBy.sessionId === sessionId)
}

export function watchedPullRequests<Link extends Pick<SessionPullRequestLink, 'watch'>>(links: readonly Link[]): (Link & Required<Pick<SessionPullRequestLink, 'watch'>>)[] {
  return links
    .filter((link): link is Link & Required<Pick<SessionPullRequestLink, 'watch'>> => link.watch !== undefined)
    .sort((left, right) => left.watch.startedAt - right.watch.startedAt)
}
