import { firstPartyClientFor, type AuthorizationServerEndpoints, type FirstPartyClientId } from '@solus/contracts/first-party-clients'
import type { OAuthClient } from '@solus/contracts/integrations/oauth-protocol'
import { GOOGLE_CLIENT_ID } from '../google/client-id'
import { GOOGLE_CLIENT_SECRET } from '../google/client-secret'
import { GOOGLE_WORKSPACE_CLIENT_ID, GOOGLE_WORKSPACE_CLIENT_SECRET } from '../google/workspace-client'
import { GITHUB_CLIENT_ID } from '../providers/github/client-id'

export function hasFirstPartyClient(id: FirstPartyClientId): boolean {
  switch (id) {
    case 'github': return GITHUB_CLIENT_ID !== ''
    case 'google': return GOOGLE_CLIENT_ID !== '' && GOOGLE_CLIENT_SECRET !== ''
    case 'google-workspace': return GOOGLE_WORKSPACE_CLIENT_ID !== '' && GOOGLE_WORKSPACE_CLIENT_SECRET !== ''
  }
}

export function firstPartyFor(server: AuthorizationServerEndpoints, url: string): FirstPartyClientId | undefined {
  const client = firstPartyClientFor(server)
  return client && hasFirstPartyClient(client.id) && client.serves(url) ? client.id : undefined
}

export function firstPartyOAuthClient(id: FirstPartyClientId): OAuthClient | null {
  if (!hasFirstPartyClient(id)) return null
  switch (id) {
    case 'github': return null
    case 'google': return { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, tokenEndpointAuthMethod: 'client_secret_post', redirectUris: [] }
    case 'google-workspace': return { clientId: GOOGLE_WORKSPACE_CLIENT_ID, clientSecret: GOOGLE_WORKSPACE_CLIENT_SECRET, tokenEndpointAuthMethod: 'client_secret_post', redirectUris: [] }
  }
}
