
export type AtlassianProduct = 'jira'

export interface AtlassianStatus {
  connected: boolean
  siteUrl?: string
  cloudId?: string
  siteName?: string
  products?: AtlassianProduct[]
  oauthAvailable?: boolean
  apiTokenAvailable?: boolean
  authMethod?: 'oauth' | 'apiToken'
}

export interface AtlassianApiTokenInput {
  siteUrl: string
  email: string
  apiToken: string
}

export const ATLASSIAN_API_TOKEN_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens'

export type AtlassianApiTokenConnectResult =
  | { ok: true }
  | { ok: false; error: string }

export interface AtlassianJiraProject {
  key: string
  name: string
}

export type AtlassianOAuthStartResult =
  | { ok: true; authUrl: string; expiresAt: number }
  | { ok: false; error: string }

export interface AtlassianOAuthCompleted {
  connected: boolean
  error?: string
}
