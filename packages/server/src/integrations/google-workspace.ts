import type { CatalogCategoryId, CatalogEntry, RemoteIntegrationAuth } from '@solus/contracts/integration-types'
import { GOOGLE_WORKSPACE_DISCOVERY_URL, googleWorkspaceScopes, googleWorkspaceUrl, type GoogleWorkspaceHost } from '@solus/contracts/integrations/google-workspace'

const SETUP_GUIDE = 'https://developers.google.com/workspace/guides/configure-mcp-servers'

interface WorkspaceService {
  slug: string
  name: string
  host: GoogleWorkspaceHost
  description: string
  category: CatalogCategoryId
  replaces?: string
}

// Google's generally available endpoints; their scopes are in `@solus/contracts/integrations/google-workspace`.
const SERVICES: WorkspaceService[] = [
  { slug: 'gmail', name: 'Gmail', host: 'gmailmcp.googleapis.com', description: 'Search mail, manage drafts and labels, and send and reply to messages.', category: 'communication', replaces: 'gmail' },
  { slug: 'google-calendar', name: 'Google Calendar', host: 'calendarmcp.googleapis.com', description: 'Find available times, manage events, and respond to invitations.', category: 'productivity', replaces: 'google-calendar' },
  { slug: 'google-drive', name: 'Google Drive', host: 'drivemcp.googleapis.com', description: 'Find, read, create, and update files in Google Drive.', category: 'productivity', replaces: 'google-drive' },
  { slug: 'google-docs', name: 'Google Docs', host: 'docsmcp.googleapis.com', description: 'Read and edit documents, comments, and suggestions.', category: 'knowledge', replaces: 'google-docs' },
  { slug: 'google-sheets', name: 'Google Sheets', host: 'sheetsmcp.googleapis.com', description: 'Read and update spreadsheets, formulas, and cell ranges.', category: 'data', replaces: 'google-sheets' },
  { slug: 'google-slides', name: 'Google Slides', host: 'slidesmcp.googleapis.com', description: 'Read and edit presentations and individual slides.', category: 'productivity', replaces: 'google-slides' },
  { slug: 'google-tasks', name: 'Google Tasks', host: 'tasksmcp.googleapis.com', description: 'List, create, update, complete, and restore tasks.', category: 'productivity', replaces: 'google-tasks' },
  { slug: 'google-contacts', name: 'Google Contacts', host: 'people.googleapis.com', description: 'Search contacts and the Workspace directory through the Google People API.', category: 'communication', replaces: 'google-contacts' },
  { slug: 'google-chat', name: 'Google Chat', host: 'chatmcp.googleapis.com', description: 'Search conversations, read and send messages, and manage notifications.', category: 'communication' },
]

const servicesByUrl = new Map(SERVICES.map((service) => [googleWorkspaceUrl(service.host), service]))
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

/**
 * Google takes only an agentic client it issued: Solus's, which Solus Cloud
 * holds, or one the owner enters. Its OAuth server is known even if the MCP
 * endpoint answers an anonymous discovery request.
 */
export function googleWorkspaceAuth(url: string): Extract<RemoteIntegrationAuth, { kind: 'oauth' }> | undefined {
  const scopes = googleWorkspaceScopes(url)
  if (!scopes) return undefined
  return { kind: 'oauth', discover: GOOGLE_WORKSPACE_DISCOVERY_URL, registration: 'client-required', scopes, firstParty: 'google-workspace' }
}
