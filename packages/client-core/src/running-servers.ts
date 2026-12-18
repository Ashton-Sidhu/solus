import type { RunningServersRow } from './running-servers/running-servers'
import { hostPathKey } from '@solus/contracts/host-path'

export { RunningServersController } from './running-servers/controller'
export { RunningServers, runningServerTunnelUrl } from './running-servers/running-servers'
export type { RunningServersScope, RunningServersSource, RunningServersStoreState } from './running-servers/controller'
export type { RunningServersRow }

export function groupRunningServers(rows: readonly RunningServersRow[]) {
  const groups = new Map<string, { key: string; sessionId: string | null; rows: RunningServersRow[] }>()
  for (const row of rows) {
    const sessionId = row.server.startedBySessionId
    const key = sessionId ? `session:${sessionId}` : JSON.stringify([row.server.serverId, row.endpoint.endpointId])
    const group = groups.get(key)
    if (group) group.rows.push(row)
    else groups.set(key, { key, sessionId, rows: [row] })
  }
  return [...groups.values()]
}

export function runningServerFolderPaths(
  workingDirectory: string | null | undefined,
  folders: readonly { path: string; granted: boolean }[] = [],
): string[] {
  const paths = new Map<string, string>()
  for (const path of [workingDirectory, ...folders.filter((folder) => folder.granted).map((folder) => folder.path)]) {
    if (!path || path === '~') continue
    const key = hostPathKey(path)
    if (!paths.has(key)) paths.set(key, path)
  }
  return [...paths.values()]
}
