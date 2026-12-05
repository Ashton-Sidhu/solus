import { isSessionBusyStatus, type SessionStatus } from '@solus/contracts/types'
import type { RunningServer } from '@solus/contracts/running-servers'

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
