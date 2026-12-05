
export interface SessionHomeHosts {
  isSolusApi(serverId: string | null | undefined): boolean
  isConnected(serverId: string | null | undefined): boolean
  newestHostOf?(sessionId: string, serverIds: readonly string[]): string | null
}

export interface SessionHomeRow {
  sessionId?: string | null
  serverId: string | null
  runnerOffline?: boolean
}

type HomeEntry<Row> = { sessionId: string; homes: Row[] } | { sessionId: null; row: Row }

export function mergeSessionHomes<Row extends SessionHomeRow>(rows: readonly Row[], hosts: SessionHomeHosts): Row[] {
  const groups = new Map<string, Row[]>()
  const order: HomeEntry<Row>[] = []
  for (const row of rows) {
    if (!row.sessionId) {
      order.push({ sessionId: null, row })
      continue
    }
    const group = groups.get(row.sessionId)
    if (group) group.push(row)
    else {
      const homes = [row]
      groups.set(row.sessionId, homes)
      order.push({ sessionId: row.sessionId, homes })
    }
  }
  const merged: Row[] = []
  for (const entry of order) {
    if (entry.sessionId === null) {
      merged.push(entry.row)
      continue
    }
    const group = entry.homes
    const runners = group.filter((row) => !hosts.isSolusApi(row.serverId))
    const record = group.find((row) => hosts.isSolusApi(row.serverId))
    const connectedRunners = runners.filter((row) => hosts.isConnected(row.serverId))
    const newest = connectedRunners.length > 1
      ? hosts.newestHostOf?.(entry.sessionId, connectedRunners.map((row) => row.serverId!)) ?? null
      : null
    const connectedRunner = connectedRunners.find((row) => row.serverId === newest) ?? connectedRunners[0]
    if (connectedRunner) {
      merged.push(connectedRunner)
      continue
    }
    if (record) {
      merged.push({ ...record, runnerOffline: true })
      continue
    }
    merged.push(runners[0]!)
  }
  return merged
}
