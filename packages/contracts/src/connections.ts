




export const CONNECTION_PROVIDERS = ['github', 'atlassian'] as const
export type ConnectionProvider = (typeof CONNECTION_PROVIDERS)[number]

export const CONNECTION_LABELS: Record<ConnectionProvider, string> = {
  github: 'GitHub',
  atlassian: 'Atlassian',
}

export type ConnectionReason =
  | 'pull-requests'
  | 'issues'
  | 'jira'
  | 'unspecified'

export interface ConnectionConnectNeeded {
  accountConnectionsUrl?: string
  provider: ConnectionProvider
  reason: ConnectionReason
  sessionId: string
}

export function isConnectionProvider(value: string): value is ConnectionProvider {
  return (CONNECTION_PROVIDERS as readonly string[]).includes(value)
}
