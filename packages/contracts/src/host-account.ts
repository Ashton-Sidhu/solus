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

export const HOST_ADDRESS_SHARING_ANSWERS = ['unasked', 'not-now', 'shared'] as const
export type HostAddressSharingAnswer = typeof HOST_ADDRESS_SHARING_ANSWERS[number]

export interface HostAddressSharing {
  answer: HostAddressSharingAnswer
  address: string | null
  reach: 'internet' | 'tailnet' | null
  isRegistered: boolean
  error: string | null
}
