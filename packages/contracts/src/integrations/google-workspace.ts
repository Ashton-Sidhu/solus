import { z } from 'zod'
import type { OAuthSignInOptions } from './oauth-protocol'

/**
 * Google's generally available Workspace MCP servers, by host, with the
 * scopes their tools need. Shared by the host, which lists and signs in to
 * them, and Solus Cloud, which signs a person in with Solus's Google
 * Workspace client. https://developers.google.com/workspace/guides/mcp-server-tools
 */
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

/** Each product's own logo: Google's servers name none, and a logo service knows only the `googleapis.com` "G". */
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

/** The product logo of the Workspace server at `url`, by its host, or undefined for any other address. */
export function googleWorkspaceIcon(url: string): string | undefined {
  const host = URL.canParse(url) ? new URL(url).hostname : ''
  return isWorkspaceHost(host) ? `https://ssl.gstatic.com/images/branding/product/2x/${SERVER_ICONS[host]}_48dp.png` : undefined
}

export const GOOGLE_WORKSPACE_DISCOVERY_URL = 'https://accounts.google.com/.well-known/openid-configuration'

/** The account the connection is labelled with; Google's MCP servers do not name it. */
const IDENTITY_SCOPES = ['openid', 'email']

const fullScope = (scope: string) => `https://www.googleapis.com/auth/${scope}`

export function googleWorkspaceUrl(host: GoogleWorkspaceHost): string {
  return `https://${host}/mcp/v1`
}

/** The default scopes of the Workspace server at exactly `url`, or undefined for any other address. */
export function googleWorkspaceScopes(url: string): string[] | undefined {
  const host = GOOGLE_WORKSPACE_HOSTS.find((candidate) => googleWorkspaceUrl(candidate) === url)
  return host ? SERVER_SCOPES[host].map(fullScope) : undefined
}

/** Every scope a Workspace sign-in may ask for. */
export const GOOGLE_WORKSPACE_SCOPES: readonly string[] = [...IDENTITY_SCOPES, ...Object.values(SERVER_SCOPES).flat().map(fullScope)]

/**
 * What a sign-in to the Workspace server at `url` asks for, or null for any
 * other server: the scopes the person chose, else the server's own, with a
 * refresh token. It sends no `resource`: Google grants these tokens for its
 * product scopes, not for the MCP address.
 */
export function googleWorkspaceSignIn(url: string, chosenScopes?: readonly string[]): OAuthSignInOptions | null {
  const scopes = googleWorkspaceScopes(url)
  if (!scopes) return null
  return {
    scopes: [...new Set([...IDENTITY_SCOPES, ...(chosenScopes ?? scopes)])],
    params: { access_type: 'offline', prompt: 'select_account consent' },
  }
}

/** The Google account a Workspace token belongs to, for the connection label; null when Google does not say. */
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
