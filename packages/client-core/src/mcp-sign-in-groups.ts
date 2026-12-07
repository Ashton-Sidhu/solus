import type { Integration, IntegrationConnection } from '@solus/contracts/integration-types'

const groupNames = ['Signed in', 'Needs sign-in', 'Other servers'] as const
type GroupName = typeof groupNames[number]
type Connections = ReadonlyMap<string, Pick<IntegrationConnection, 'status'>>

function groupOf(server: Integration, connections: Connections | undefined): GroupName {
  if (!connections || server.usesHostCredentials || (server.auth.kind !== 'oauth' && server.auth.kind !== 'cli')) return 'Other servers'
  const status = connections.get(server.id)?.status
  if (status === 'connected') return 'Signed in'
  if (!status || status === 'needs-sign-in' || status === 'needs-solus-sign-in') return 'Needs sign-in'
  return 'Other servers'
}

export function mcpSignInRows(servers: readonly Integration[], connections: Connections | undefined) {
  const groups = new Map<GroupName, Integration[]>()
  for (const server of servers) {
    const group = groupOf(server, connections)
    const entries = groups.get(group)
    if (entries) entries.push(server)
    else groups.set(group, [server])
  }
  return groupNames.flatMap((group) => (groups.get(group) ?? [])
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((integration, index) => ({
      integration,
      heading: index === 0 && (group !== 'Other servers' || groups.size > 1) ? group : null,
    })))
}
