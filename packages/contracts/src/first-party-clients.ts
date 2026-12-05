import { z } from 'zod'
import { GITHUB_OAUTH_SCOPES } from './github-auth'
import { GOOGLE_WORKSPACE_HOSTS, GOOGLE_WORKSPACE_SCOPES } from './integrations/google-workspace'

export const firstPartyClientIdSchema = z.enum(['github', 'google', 'google-workspace'])
export type FirstPartyClientId = z.infer<typeof firstPartyClientIdSchema>

const GOOGLE_INTEGRATION_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/meetings.space.created',
  'https://www.googleapis.com/auth/meetings.space.readonly',
  'https://www.googleapis.com/auth/meetings.space.settings',
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.settings.basic',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/presentations',
  'https://www.googleapis.com/auth/forms.body',
  'https://www.googleapis.com/auth/forms.responses.readonly',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/contacts.other.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
  'https://www.googleapis.com/auth/user.addresses.read',
  'https://www.googleapis.com/auth/user.birthday.read',
  'https://www.googleapis.com/auth/user.emails.read',
  'https://www.googleapis.com/auth/user.gender.read',
  'https://www.googleapis.com/auth/user.organization.read',
  'https://www.googleapis.com/auth/user.phonenumbers.read',
  'https://www.googleapis.com/auth/photoslibrary.appendonly',
  'https://www.googleapis.com/auth/photoslibrary.edit.appcreateddata',
  'https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata',
  'https://www.googleapis.com/auth/photospicker.mediaitems.readonly',
  'https://www.googleapis.com/auth/webmasters',
] as const

export interface AuthorizationServerEndpoints {
  authorizationEndpoint: string
  tokenEndpoint: string
}

interface FirstPartyClientDefinition extends AuthorizationServerEndpoints {
  id: FirstPartyClientId
  label: string
  allowedScopes: readonly string[]
  mcpHosts: readonly string[]
  signsInThroughAccount?: boolean
}

const SOLUS_SERVER_SCHEME = 'solus:'

export class FirstPartyClient {
  constructor(private readonly definition: FirstPartyClientDefinition) {}

  get id(): FirstPartyClientId {
    return this.definition.id
  }

  get label(): string {
    return this.definition.label
  }

  get signsInThroughAccount(): boolean {
    return this.definition.signsInThroughAccount === true
  }

  isAuthorizationServer(server: AuthorizationServerEndpoints): boolean {
    return this.definition.authorizationEndpoint === server.authorizationEndpoint && this.definition.tokenEndpoint === server.tokenEndpoint
  }

  serves(url: string): boolean {
    if (url.startsWith(SOLUS_SERVER_SCHEME)) return true
    return URL.canParse(url) && this.definition.mcpHosts.includes(new URL(url).hostname)
  }

  scopesAllowed(requested: readonly string[]): string[] {
    return requested.filter((scope) => this.definition.allowedScopes.includes(scope))
  }
}

export const FIRST_PARTY_CLIENTS: readonly FirstPartyClient[] = [
  new FirstPartyClient({
    id: 'github',
    label: 'Solus for GitHub',
    authorizationEndpoint: 'https://github.com/login/oauth/authorize',
    tokenEndpoint: 'https://github.com/login/oauth/access_token',
    allowedScopes: GITHUB_OAUTH_SCOPES,
    mcpHosts: ['api.githubcopilot.com'],
  }),
  new FirstPartyClient({
    id: 'google',
    label: 'Solus for Google',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    allowedScopes: GOOGLE_INTEGRATION_SCOPES,
    mcpHosts: [],
  }),
  new FirstPartyClient({
    id: 'google-workspace',
    label: 'Solus for Google Workspace',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    allowedScopes: GOOGLE_WORKSPACE_SCOPES,
    mcpHosts: GOOGLE_WORKSPACE_HOSTS,
    signsInThroughAccount: true,
  }),
]

export function firstPartyClientFor(server: AuthorizationServerEndpoints): FirstPartyClient | null {
  return FIRST_PARTY_CLIENTS.find((client) => client.isAuthorizationServer(server)) ?? null
}

export function firstPartyClientById(id: FirstPartyClientId): FirstPartyClient {
  const client = FIRST_PARTY_CLIENTS.find((candidate) => candidate.id === id)
  if (!client) throw new Error(`No first-party client ${id}.`)
  return client
}
