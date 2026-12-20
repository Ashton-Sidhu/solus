import type { RunningServersRow } from './running-servers/running-servers'
import { hostPathBaseName, hostPathKey } from '@solus/contracts/host-path'

export { RunningServersController } from './running-servers/controller'
export { RunningServers, runningServerTunnelUrl } from './running-servers/running-servers'
export type { RunningServersScope, RunningServersSource, RunningServersStoreState } from './running-servers/controller'
export type { RunningServersRow }

export function runningServerLabel({ endpoint, server }: RunningServersRow) {
  const { name, workingDirectory } = server.process
  return endpoint.response?.pageTitle || (workingDirectory && hostPathBaseName(workingDirectory)) || name
}

export interface RunningServerGroup {
  key: string
  sessionId: string | null
  isCurrent: boolean
  rows: [RunningServersRow, ...RunningServersRow[]]
}

export function groupRunningServers(rows: readonly RunningServersRow[], currentSessionId?: string) {
  const groups = new Map<string, RunningServerGroup>()
  for (const row of rows) {
    const sessionId = row.server.startedBySessionId
    const key = sessionId ? `session:${sessionId}` : JSON.stringify([row.server.serverId, row.endpoint.endpointId])
    const group = groups.get(key)
    if (group) group.rows.push(row)
    else groups.set(key, { key, sessionId, isCurrent: !!sessionId && sessionId === currentSessionId, rows: [row] })
  }
  const current = currentSessionId && groups.get(`session:${currentSessionId}`)
  if (!current) return [...groups.values()]
  groups.delete(current.key)
  return [current, ...groups.values()]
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
