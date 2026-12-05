import { z } from 'zod'
import type { OAuthSignInOptions } from './oauth-protocol'

const SERVER_SCOPES = {
  'gmailmcp.googleapis.com': ['gmail.modify', 'gmail.settings.basic'],
  'calendarmcp.googleapis.com': ['calendar.readonly', 'calendar.events'],
  'drivemcp.googleapis.com': ['drive'],
  'docsmcp.googleapis.com': ['documents'],
  'sheetsmcp.googleapis.com': ['spreadsheets'],
  'slidesmcp.googleapis.com': ['presentations'],
  'tasksmcp.googleapis.com': ['tasks'],
  'people.googleapis.com': ['contacts.readonly', 'directory.readonly', 'userinfo.profile'],
  'chatmcp.googleapis.com': ['chat.messages', 'chat.spaces.readonly', 'chat.memberships.readonly', 'chat.users.readstate', 'chat.users.spacesettings'],
} as const satisfies Record<string, readonly string[]>

export type GoogleWorkspaceHost = keyof typeof SERVER_SCOPES

const isWorkspaceHost = (host: string): host is GoogleWorkspaceHost => host in SERVER_SCOPES

export const GOOGLE_WORKSPACE_HOSTS: readonly GoogleWorkspaceHost[] = Object.keys(SERVER_SCOPES).filter(isWorkspaceHost)

const SERVER_ICONS: Record<GoogleWorkspaceHost, string> = {
  'gmailmcp.googleapis.com': 'gmail_2020q4',
  'calendarmcp.googleapis.com': 'calendar_2020q4',
  'drivemcp.googleapis.com': 'drive_2020q4',
  'docsmcp.googleapis.com': 'docs_2020q4',
  'sheetsmcp.googleapis.com': 'sheets_2020q4',
  'slidesmcp.googleapis.com': 'slides_2020q4',
  'tasksmcp.googleapis.com': 'tasks',
  'people.googleapis.com': 'contacts_2022',
  'chatmcp.googleapis.com': 'chat_2020q4',
}

export function googleWorkspaceIcon(url: string): string | undefined {
  const host = URL.canParse(url) ? new URL(url).hostname : ''
  return isWorkspaceHost(host) ? `https://ssl.gstatic.com/images/branding/product/2x/${SERVER_ICONS[host]}_48dp.png` : undefined
}

export const GOOGLE_WORKSPACE_DISCOVERY_URL = 'https://accounts.google.com/.well-known/openid-configuration'

const IDENTITY_SCOPES = ['openid', 'email']

const fullScope = (scope: string) => `https://www.googleapis.com/auth/${scope}`

export function googleWorkspaceUrl(host: GoogleWorkspaceHost): string {
  return `https://${host}/mcp/v1`
}

export function googleWorkspaceScopes(url: string): string[] | undefined {
  const host = GOOGLE_WORKSPACE_HOSTS.find((candidate) => googleWorkspaceUrl(candidate) === url)
  return host ? SERVER_SCOPES[host].map(fullScope) : undefined
}

export const GOOGLE_WORKSPACE_SCOPES: readonly string[] = [...IDENTITY_SCOPES, ...Object.values(SERVER_SCOPES).flat().map(fullScope)]

export function googleWorkspaceSignIn(url: string, chosenScopes?: readonly string[]): OAuthSignInOptions | null {
  const scopes = googleWorkspaceScopes(url)
  if (!scopes) return null
  return {
    scopes: [...new Set([...IDENTITY_SCOPES, ...(chosenScopes ?? scopes)])],
    params: { access_type: 'offline', prompt: 'select_account consent' },
  }
}

export async function googleAccountEmail(accessToken: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const response = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { authorization: `Bearer ${accessToken}` },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return null
    const profile = z.object({ email: z.email() }).safeParse(await response.json())
    return profile.success ? profile.data.email : null
  } catch {
    return null
  }
}
