import type { CatalogCategoryId, CatalogEntry, RemoteIntegrationAuth } from '@solus/contracts/integration-types'

const SETUP_GUIDE = 'https://developers.google.com/workspace/guides/configure-mcp-servers'
const DISCOVERY_URL = 'https://accounts.google.com/.well-known/openid-configuration'
const IDENTITY_SCOPES = ['openid', 'email']

interface WorkspaceService {
  slug: string
  name: string
  host: string
  description: string
  category: CatalogCategoryId
  scopes: string[]
  replaces?: string
}

// Google's generally available endpoints and the default scopes for their tools.
// https://developers.google.com/workspace/guides/mcp-elicitation
const SERVICES: WorkspaceService[] = [
  { slug: 'gmail', name: 'Gmail', host: 'gmailmcp.googleapis.com', description: 'Search mail, manage drafts and labels, and send and reply to messages.', category: 'communication', scopes: ['gmail.modify', 'gmail.settings.basic'], replaces: 'gmail' },
  { slug: 'google-calendar', name: 'Google Calendar', host: 'calendarmcp.googleapis.com', description: 'Find available times, manage events, and respond to invitations.', category: 'productivity', scopes: ['calendar.readonly', 'calendar.events'], replaces: 'google-calendar' },
  { slug: 'google-drive', name: 'Google Drive', host: 'drivemcp.googleapis.com', description: 'Find, read, create, and update files in Google Drive.', category: 'productivity', scopes: ['drive'], replaces: 'google-drive' },
  { slug: 'google-docs', name: 'Google Docs', host: 'docsmcp.googleapis.com', description: 'Read and edit documents, comments, and suggestions.', category: 'knowledge', scopes: ['documents'], replaces: 'google-docs' },
  { slug: 'google-sheets', name: 'Google Sheets', host: 'sheetsmcp.googleapis.com', description: 'Read and update spreadsheets, formulas, and cell ranges.', category: 'data', scopes: ['spreadsheets'], replaces: 'google-sheets' },
  { slug: 'google-slides', name: 'Google Slides', host: 'slidesmcp.googleapis.com', description: 'Read and edit presentations and individual slides.', category: 'productivity', scopes: ['presentations'], replaces: 'google-slides' },
  { slug: 'google-tasks', name: 'Google Tasks', host: 'tasksmcp.googleapis.com', description: 'List, create, update, complete, and restore tasks.', category: 'productivity', scopes: ['tasks'], replaces: 'google-tasks' },
  { slug: 'google-contacts', name: 'Google Contacts', host: 'people.googleapis.com', description: 'Search contacts and the Workspace directory through the Google People API.', category: 'communication', scopes: ['contacts.readonly', 'directory.readonly', 'userinfo.profile'], replaces: 'google-contacts' },
  { slug: 'google-chat', name: 'Google Chat', host: 'chatmcp.googleapis.com', description: 'Search conversations, read and send messages, and manage notifications.', category: 'communication', scopes: ['chat.messages', 'chat.spaces.readonly', 'chat.memberships.readonly', 'chat.users.readstate', 'chat.users.spacesettings'] },
]

const servicesByUrl = new Map(SERVICES.map((service) => [`https://${service.host}/mcp/v1`, service]))
const replacements = new Map<string, string>([...servicesByUrl].flatMap(([url, service]) => service.replaces ? [[`solus:${service.replaces}`, url] as const] : []))

/** Old records stay removable, but their sign-ins cannot be used with the new endpoint. */
export function retiredGoogleConnectorMessage(url: string): string | undefined {
  const replacement = replacements.get(url)
  if (replacement) return `This Google connector was replaced. In Settings → MCP, connect the Google-hosted server at ${replacement} and remove the old entry.`
}

export const GOOGLE_WORKSPACE_CATALOG: CatalogEntry[] = [...servicesByUrl].map(([url, service]) => ({
  id: `solus:${service.slug}`,
  kind: 'mcp',
  slug: service.slug,
  name: service.name,
  description: service.description,
  domain: 'workspace.google.com',
  categories: [service.category],
  popularity: null,
  source: 'solus',
  url,
  authHelp: SETUP_GUIDE,
}))

/** Google uses a user-supplied agentic client. Its OAuth server is known even if the MCP endpoint answers an anonymous discovery request. */
export function googleWorkspaceAuth(url: string): Extract<RemoteIntegrationAuth, { kind: 'oauth' }> | undefined {
  const service = servicesByUrl.get(url)
  if (!service) return undefined
  return {
    kind: 'oauth',
    discover: DISCOVERY_URL,
    registration: 'client-required',
    scopes: service.scopes.map((scope) => `https://www.googleapis.com/auth/${scope}`),
  }
}

export function googleWorkspaceSignIn(scopes: readonly string[] | undefined) {
  return {
    scopes: [...new Set([...IDENTITY_SCOPES, ...(scopes ?? [])])],
    params: { access_type: 'offline', prompt: 'select_account consent' },
  }
}
