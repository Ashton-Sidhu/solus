export interface HostAccountOrganization {
  organizationId: string
  name?: string
}

export const HOST_ACCOUNT_CONNECTIONS = ['unasked', 'not-now', 'connected'] as const
export type HostAccountConnection = typeof HOST_ACCOUNT_CONNECTIONS[number]

export type HostAccountState =
  | { kind: 'signed-out'; connection?: HostAccountConnection }
  | { kind: 'signed-in'; accountId: string; displayName?: string; email?: string; organizations: HostAccountOrganization[]; connection?: HostAccountConnection }

export function hostAccountConnectionOf(state: HostAccountState): HostAccountConnection {
  return state.connection ?? (state.kind === 'signed-in' ? 'connected' : 'unasked')
}
