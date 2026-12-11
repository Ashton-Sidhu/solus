
import { z } from 'zod'
import { resourceRoleSchema } from './sharing'
import { firstPartyClientIdSchema } from './first-party-clients'
import type { FoundPortPlace, FoundPortScan, IntegrationReachable } from './integrations/local-servers'

export const noAuthSchema = z.object({
  kind: z.literal('none'),
  oauth: z.object({ discover: z.string().min(1) }).optional(),
})

export const keySchemeSchema = z.enum(['bearer', 'basic', 'other', 'unspecified'])
export type KeyScheme = z.infer<typeof keySchemeSchema>

export const oauthScopeSchema = z.string().min(1).max(256).regex(/^[\x21\x23-\x5B\x5D-\x7E]+$/, 'A scope has no spaces, quotes, or backslashes')

export const oauthScopesSchema = z.array(oauthScopeSchema).min(1).max(64)

export const oauthAuthSchema = z.object({
  kind: z.literal('oauth'),
  discover: z.string().min(1),
  scopes: oauthScopesSchema.optional(),
  registration: z.enum(['dynamic', 'metadata-document', 'client-required']),
  clientId: z.string().min(1).optional(),
  hasClientSecret: z.boolean().optional(),
  registeredClientId: z.string().min(1).max(512).optional(),
  awaitsClientDocument: z.literal(true).optional(),
  firstParty: firstPartyClientIdSchema.optional(),
})

export const bearerAuthSchema = z.object({
  kind: z.literal('bearer'),
  scheme: keySchemeSchema,
})

export const integrationEnvNameSchema = z.string().max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use letters, digits, and underscores, and do not start with a digit')

export const integrationEnvNamesSchema = z.array(integrationEnvNameSchema).max(64)
  .refine((names) => new Set(names).size === names.length, 'Give each environment variable name once')

const RESERVED_HEADER_NAMES = new Set(['host', 'content-length', 'content-type', 'accept', 'connection', 'transfer-encoding', 'te', 'upgrade', 'keep-alive', 'proxy-authorization', 'cookie', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id'])

export const integrationHeaderNameSchema = z.string().min(1).max(128)
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, 'Use letters, digits, and hyphens in a header name')
  .refine((name) => !RESERVED_HEADER_NAMES.has(name.toLowerCase()), 'Solus sets this header itself')

export const integrationHeaderNamesSchema = z.array(integrationHeaderNameSchema).min(1).max(32)
  .refine((names) => new Set(names.map((name) => name.toLowerCase())).size === names.length, 'Give each header name once')

const headersAuthSchema = z.object({ kind: z.literal('headers'), names: integrationHeaderNamesSchema }).strict()

export const remoteIntegrationAuthSchema = z.discriminatedUnion('kind', [noAuthSchema, oauthAuthSchema, bearerAuthSchema])
export type RemoteIntegrationAuth = z.infer<typeof remoteIntegrationAuthSchema>

const cliAuthSchema = z.object({ kind: z.literal('cli') }).strict()

export const integrationAuthSchema = z.discriminatedUnion('kind', [
  noAuthSchema,
  oauthAuthSchema,
  bearerAuthSchema,
  headersAuthSchema,
  z.object({ kind: z.literal('env'), names: integrationEnvNamesSchema.refine((names) => names.length > 0, 'Name at least one environment variable') }),
  cliAuthSchema,
])
export type IntegrationAuth = z.infer<typeof integrationAuthSchema>

export const integrationKindSchema = z.enum(['mcp', 'solus', 'stdio'])
export type IntegrationKind = z.infer<typeof integrationKindSchema>

const SOLUS_ADDRESS_PREFIX = 'solus:'

export const solusServerAddressSchema = z.string().regex(/^solus:[a-z0-9]+(?:-[a-z0-9]+)*$/)

export function solusServerAddress(serverId: string): string {
  return `${SOLUS_ADDRESS_PREFIX}${serverId}`
}

export function solusServerIdOf(address: string): string | null {
  return solusServerAddressSchema.safeParse(address).success ? address.slice(SOLUS_ADDRESS_PREFIX.length) : null
}

export const integrationLaunchSchema = z.object({
  command: z.string().min(1).max(1024),
  args: z.array(z.string().max(4096)).max(64),
  cwd: z.string().min(1).max(4096).optional(),
}).strict()
export type IntegrationLaunch = z.infer<typeof integrationLaunchSchema>

export const integrationIdleStopSchema = z.union([z.number().int().min(1).max(24 * 60), z.literal('never')])
export type IntegrationIdleStop = z.infer<typeof integrationIdleStopSchema>

export const DEFAULT_IDLE_STOP_MINUTES = 10

export const stdioServerAddressSchema = z.string().regex(/^stdio:[0-9a-f]{16}$/)

export const integrationIconSchema = z.object({
  light: z.string().startsWith('data:image/'),
  dark: z.string().startsWith('data:image/').optional(),
})
export type IntegrationIcon = z.infer<typeof integrationIconSchema>

export const integrationSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  ownerKey: z.string().min(1),
  kind: integrationKindSchema,
  slug: z.string().min(1),
  name: z.string().min(1),
  url: z.string().min(1),
  auth: integrationAuthSchema,
  usesHostCredentials: z.literal(true).optional(),
  launch: integrationLaunchSchema.optional(),
  idleStop: integrationIdleStopSchema.optional(),
  folderKey: z.string().min(1).optional(),
  folderName: z.string().min(1).optional(),
  offInFolders: z.array(z.string().min(1)).optional(),
  projectId: z.string().min(1).optional(),
  projectName: z.string().min(1).optional(),
  offInProjects: z.array(z.string().min(1)).optional(),
  disabledTools: z.array(z.string()).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
  role: resourceRoleSchema.optional(),
  icon: integrationIconSchema.optional(),
  projectServer: z.literal(true).optional(),
})
export type Integration = z.infer<typeof integrationSchema>

export const catalogEntrySchema = z.object({
  id: z.string().min(1),
  kind: integrationKindSchema,
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  domain: z.string(),
  icon: z.string().optional(),
  categories: z.array(z.string()),
  popularity: z.number().nullable(),
  url: z.string().min(1),
  source: z.literal('solus').optional(),
  authHelp: z.string().optional(),
})
export type CatalogEntry = z.infer<typeof catalogEntrySchema>

export const integrationToolSummarySchema = z.object({
  name: z.string().min(1),
  title: z.string().optional(),
  description: z.string(),
  readOnly: z.boolean(),
  destructive: z.boolean(),
})
export type IntegrationToolSummary = z.infer<typeof integrationToolSummarySchema>

export type IntegrationStopReason = 'idle' | 'stop' | 'limit'

export interface IntegrationProcessFacts {
  state: 'stopped' | 'running' | 'failed'
  message?: string
  stopReason?: IntegrationStopReason
  stderrTail?: string
  startFailure?: 'not-installed' | 'not-runnable'
}

export interface IntegrationCliSkip {
  provider: 'claude-code' | 'codex'
  serverName?: string
  scope?: 'user' | 'project'
}

export interface IntegrationFacts {
  era: 'modern' | 'legacy' | null
  instructions: string | null
  capabilities: { prompts: boolean; resources: boolean; resourceSubscribe: boolean; tasks: boolean }
  process?: IntegrationProcessFacts
  cliSkips?: IntegrationCliSkip[]
  reachable?: IntegrationReachable
  needsApproval?: true
}

export interface IntegrationResource {
  integrationId: string
  uri: string
  name: string
  title?: string
  description?: string
  mimeType?: string
  size?: number
}

export interface IntegrationResourceTemplate {
  integrationId: string
  uriTemplate: string
  name: string
  title?: string
  description?: string
  mimeType?: string
}

export interface IntegrationResourceLists {
  resources: IntegrationResource[]
  templates: IntegrationResourceTemplate[]
}

export const integrationResourceListRequestSchema = z.object({
  integrationId: z.string().min(1).optional(),
  projectPath: z.string().min(1).max(4096).optional(),
  projectId: z.string().min(1).max(200).optional(),
}).strict()
export type IntegrationResourceListRequest = z.infer<typeof integrationResourceListRequestSchema>

const resourceUriSchema = z.string().min(1).max(2048)

export const integrationResourceAttachRequestSchema = z.union([
  z.object({ integrationId: z.string().min(1), uri: resourceUriSchema }).strict(),
  z.object({
    integrationId: z.string().min(1),
    uriTemplate: resourceUriSchema,
    arguments: z.array(z.object({ name: z.string().min(1).max(200), value: z.string().max(2048) }).strict()).max(20),
  }).strict(),
])
export type IntegrationResourceAttachRequest = z.infer<typeof integrationResourceAttachRequestSchema>

export type AttachedIntegrationResource = IntegrationResource | (IntegrationResourceTemplate & { arguments: Array<{ name: string; value: string }> })

export function resourceAttachRequest(resource: AttachedIntegrationResource): IntegrationResourceAttachRequest {
  return 'uri' in resource
    ? { integrationId: resource.integrationId, uri: resource.uri }
    : { integrationId: resource.integrationId, uriTemplate: resource.uriTemplate, arguments: resource.arguments }
}

export type ToolAccess = 'Read' | 'Write' | 'Destructive'

export function toolAccess(tool: Pick<IntegrationToolSummary, 'readOnly' | 'destructive'>): ToolAccess {
  if (tool.destructive) return 'Destructive'
  return tool.readOnly ? 'Read' : 'Write'
}

export const integrationProbeSignalSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('request'),
    method: z.enum(['server/discover', 'initialize', 'tools/list']),
    status: z.number().int(),
    media: z.enum(['json', 'event-stream', 'html', 'text', 'other', 'none']),
    answer: z.enum(['result', 'error', 'none']),
    challenge: z.object({
      scheme: z.enum(['bearer', 'basic', 'other']),
      resourceMetadata: z.boolean(),
      scope: z.boolean(),
    }).optional(),
  }),
  z.object({
    kind: z.literal('revision'),
    revision: z.enum(['2026-07-28', 'legacy']),
  }),
  z.object({
    kind: z.literal('resource-metadata'),
    result: z.enum(['ok', 'missing', 'invalid', 'mismatch', 'blocked']),
  }),
  z.object({
    kind: z.literal('authorization-server-metadata'),
    result: z.enum(['ok', 'missing', 'invalid', 'unsupported', 'blocked']),
  }),
])
export type IntegrationProbeSignal = z.infer<typeof integrationProbeSignalSchema>

const probeSignalsSchema = z.array(integrationProbeSignalSchema)

export const integrationProbeResultSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('anonymous'),
    auth: remoteIntegrationAuthSchema,
    tools: z.array(integrationToolSummarySchema),
    signals: probeSignalsSchema,
  }),
  z.object({ outcome: z.literal('oauth'), auth: remoteIntegrationAuthSchema, signals: probeSignalsSchema }),
  z.object({ outcome: z.literal('credentials-required'), auth: remoteIntegrationAuthSchema, signals: probeSignalsSchema }),
  z.object({
    outcome: z.literal('undetermined'),
    reason: z.enum(['unavailable', 'unreachable', 'timeout', 'redirected', 'refused', 'not_mcp', 'initialize_error', 'tools_error', 'oauth_unusable']),
    signals: probeSignalsSchema,
  }),
])
export type IntegrationProbeResult = z.infer<typeof integrationProbeResultSchema>
export type IntegrationProbeUndeterminedReason = Extract<IntegrationProbeResult, { outcome: 'undetermined' }>['reason']

export function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(hostname)
}

export const integrationUrlSchema = z.string().trim().max(4096).refine((value) => {
  if (/[{}]|%7b|%7d/i.test(value)) return false
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHostname(url.hostname))
  return secure && !url.username && !url.password && !url.hash && !value.includes('#')
}, 'Use an HTTPS address, or HTTP on localhost, with no credentials or fragment')

const integrationNameSchema = z.string().trim().min(1).max(200)

export const integrationAddressSchema = z.union([integrationUrlSchema, solusServerAddressSchema])

export const integrationProbeRequestSchema = z.object({ url: integrationAddressSchema }).strict()
export type IntegrationProbeRequest = z.infer<typeof integrationProbeRequestSchema>

const integrationSlugInputSchema = z.string().trim().min(1).max(40)

export const integrationOAuthClientInputSchema = z.object({
  clientId: z.string().trim().min(1).max(512),
  clientSecret: z.string().max(4096).optional(),
}).strict()
export type IntegrationOAuthClientInput = z.infer<typeof integrationOAuthClientInputSchema>

const oauthChoiceFields = {
  scopes: oauthScopesSchema.optional(),
  client: integrationOAuthClientInputSchema.optional(),
}

export const integrationAuthChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('automatic'), ...oauthChoiceFields }).strict(),
  z.object({ kind: z.literal('oauth'), ...oauthChoiceFields }).strict(),
  z.object({ kind: z.literal('bearer') }).strict(),
  z.object({ kind: z.literal('none') }).strict(),
  z.object({ kind: z.literal('headers'), names: integrationHeaderNamesSchema }).strict(),
])
export type IntegrationAuthChoice = z.infer<typeof integrationAuthChoiceSchema>

export const integrationPlaceSchema = z.union([
  z.object({ projectPath: z.string().min(1).max(4096) }).strict(),
  z.object({ projectId: z.string().min(1).max(200) }).strict(),
])
export type IntegrationPlace = z.infer<typeof integrationPlaceSchema>

export interface IntegrationPlaceMember {
  path: string
  name: string
  folderKey: string
}

export type IntegrationPlaceKeys =
  | { kind: 'folder'; path: string; name: string; folderKey: string }
  | { kind: 'project'; projectId: string; name: string; members: IntegrationPlaceMember[] }

export const integrationUrlCreateRequestSchema = z.object({
  name: integrationNameSchema,
  url: integrationAddressSchema,
  slug: integrationSlugInputSchema.optional(),
  auth: integrationAuthChoiceSchema.optional(),
  projectPath: z.string().min(1).max(4096).optional(),
  projectId: z.string().min(1).max(200).optional(),
}).strict()
export type IntegrationUrlCreateRequest = z.infer<typeof integrationUrlCreateRequestSchema>

export const integrationCommandLineSchema = z.string().trim().min(1).max(8192)

export const integrationCommandCreateRequestSchema = z.object({
  name: integrationNameSchema,
  commandLine: integrationCommandLineSchema.optional(),
  launch: integrationLaunchSchema.optional(),
  envNames: integrationEnvNamesSchema.default([]),
  slug: integrationSlugInputSchema.optional(),
  projectPath: z.string().min(1).max(4096).optional(),
  projectId: z.string().min(1).max(200).optional(),
}).strict().refine((request) => (request.commandLine === undefined) !== (request.launch === undefined), 'Give a command line or a launch, not both')
export type IntegrationCommandCreateRequest = z.infer<typeof integrationCommandCreateRequestSchema>

export const integrationCreateRequestSchema = z.union([integrationUrlCreateRequestSchema, integrationCommandCreateRequestSchema])
export type IntegrationCreateRequest = z.infer<typeof integrationCreateRequestSchema>

export const integrationUpdateRequestSchema = z.object({
  id: z.string().min(1),
  name: integrationNameSchema.optional(),
  url: integrationUrlSchema.optional(),
  oauthClient: z.union([integrationOAuthClientInputSchema, z.null()]).optional(),
  scopes: z.union([oauthScopesSchema, z.null()]).optional(),
  headerNames: integrationHeaderNamesSchema.optional(),
  disabledTools: z.array(z.string().min(1).max(200)).max(1000).optional(),
  launch: integrationLaunchSchema.optional(),
  envNames: integrationEnvNamesSchema.optional(),
  idleStop: integrationIdleStopSchema.optional(),
  inPlace: z.object({ place: integrationPlaceSchema, enabled: z.boolean() }).strict().optional(),
  availableIn: z.union([z.literal('all_projects'), integrationPlaceSchema]).optional(),
}).strict().refine(
  ({ id: _id, inPlace, availableIn, idleStop, ...change }) => {
    const aloneCount = [inPlace, availableIn, idleStop].filter((value) => value !== undefined).length
    return aloneCount === 0 || (aloneCount === 1 && Object.values(change).every((value) => value === undefined))
  },
  'A project switch, a move, or a stop time goes alone, without another change.',
)
export type IntegrationUpdateRequest = z.infer<typeof integrationUpdateRequestSchema>

export const integrationIdRequestSchema = z.object({ id: z.string().min(1) }).strict()
export type IntegrationIdRequest = z.infer<typeof integrationIdRequestSchema>

export const integrationProcessStartRequestSchema = z.object({
  id: z.string().min(1),
  recheck: z.boolean().optional(),
}).strict()
export type IntegrationProcessStartRequest = z.infer<typeof integrationProcessStartRequestSchema>

export const CONFIG_FILE_KINDS = ['mcp-json', 'claude-json', 'codex-config', 'antigravity-config', 'cursor', 'vscode', 'claude-desktop'] as const
export type ConfigFileKind = (typeof CONFIG_FILE_KINDS)[number]

export interface FoundPlace {
  kind: 'file'
  file: ConfigFileKind
  scope: 'user' | 'project'
  path: string
  name: string
  filePath: string
  turnedOff?: boolean
  canTurnOff?: boolean
  canDelete?: boolean
}

export type FoundTransport =
  | { kind: 'stdio'; command: string; args: string[]; envNames: string[]; cwd?: string }
  | { kind: 'http'; url: string; headerNames: string[] }
  | { kind: 'sse'; url: string }

export type FoundUnsupportedReason = 'sse' | 'expansion' | 'not-allowed' | 'invalid'

export interface FoundServer {
  foundId: string
  fingerprint: string
  name: string
  foundIn: Array<FoundPlace | FoundPortPlace>
  transport: FoundTransport | null
  state: 'new' | 'added' | 'changed' | 'unsupported'
  integrationId?: string
  unsupported?: FoundUnsupportedReason
  projectOnly: boolean
  valuesInFile: string[]
  commandMissing?: boolean
}

export interface FoundFile {
  file: ConfigFileKind
  scope: 'user' | 'project'
  path: string
  servers: number
  problem?: string
}

export interface FoundServerList {
  servers: FoundServer[]
  files: FoundFile[]
  mayChange?: boolean
  portScan?: FoundPortScan
}

export const integrationFoundListRequestSchema = z.object({
  projectPath: z.string().min(1).max(4096).optional(),
  refresh: z.boolean().optional(),
}).strict()
export type IntegrationFoundListRequest = z.infer<typeof integrationFoundListRequestSchema>

export const integrationDiscoverRequestSchema = z.object({
  discoveryId: z.string().min(1).max(128),
  projectPath: z.string().min(1).max(4096).optional(),
  refresh: z.boolean().optional(),
}).strict()
export type IntegrationDiscoverRequest = z.infer<typeof integrationDiscoverRequestSchema>

export interface DiscoveredHost {
  hostId: string | null
  label: string
}

export interface IntegrationDiscovery {
  hosts: DiscoveredHost[]
}

export type DiscoveredHostResult =
  | { kind: 'loaded'; list: FoundServerList }
  | { kind: 'failed'; message: string }
  | { kind: 'unsupported' }

export interface IntegrationDiscoveredEvent {
  discoveryId: string
  host: DiscoveredHost
  result: DiscoveredHostResult
}

const foundHostIdSchema = z.string().min(1).max(200).optional()

export const integrationFoundAddRequestSchema = z.object({
  foundId: z.string().min(1).max(128),
  fingerprint: z.string().min(1).max(128),
  hostId: foundHostIdSchema,
  projectPath: z.string().min(1).max(4096).optional(),
  useFileValues: z.boolean().optional(),
}).strict()
export type IntegrationFoundAddRequest = z.infer<typeof integrationFoundAddRequestSchema>

export type IntegrationFoundAddResult =
  | { kind: 'saved'; integration: Integration; needsValues?: boolean }
  | { kind: 'found-changed' }

const foundPlaceRefSchema = z.object({
  file: z.enum(CONFIG_FILE_KINDS),
  path: z.string().min(1).max(4096),
  name: z.string().min(1).max(200),
}).strict()
export type FoundPlaceRef = z.infer<typeof foundPlaceRefSchema>

export const integrationFoundTestRequestSchema = z.object({
  foundId: z.string().min(1).max(128),
  fingerprint: z.string().min(1).max(128),
  hostId: foundHostIdSchema,
  projectPath: z.string().min(1).max(4096).optional(),
}).strict()
export type IntegrationFoundTestRequest = z.infer<typeof integrationFoundTestRequestSchema>

export type IntegrationFoundTestResult =
  | { kind: 'tools'; tools: IntegrationToolSummary[] }
  | { kind: 'found-changed' }

export const integrationFoundChangeRequestSchema = z.object({
  foundId: z.string().min(1).max(128),
  fingerprint: z.string().min(1).max(128),
  hostId: foundHostIdSchema,
  projectPath: z.string().min(1).max(4096).optional(),
  place: foundPlaceRefSchema,
  change: z.enum(['turn-off', 'turn-on', 'delete']),
}).strict()
export type IntegrationFoundChangeRequest = z.infer<typeof integrationFoundChangeRequestSchema>
export type IntegrationFoundChange = IntegrationFoundChangeRequest['change']

export type IntegrationFoundChangeResult = { kind: 'saved' } | { kind: 'found-changed' }

export const catalogCategoryIdSchema = z.enum(['productivity', 'code', 'data', 'knowledge', 'design', 'communication', 'sales', 'finance', 'health'])
export type CatalogCategoryId = z.infer<typeof catalogCategoryIdSchema>

interface CatalogCategory {
  id: CatalogCategoryId
  label: string
  feed: readonly string[]
}

export const CATALOG_CATEGORIES: readonly CatalogCategory[] = [
  { id: 'productivity', label: 'Productivity', feed: ['productivity', 'project-management', 'collaboration', 'automation'] },
  { id: 'code', label: 'Code and CI', feed: ['code', 'developer-tools', 'devtools', 'version-control', 'hosting', 'api', 'write code'] },
  { id: 'data', label: 'Data and analytics', feed: ['data', 'analytics', 'database', 'observability'] },
  { id: 'knowledge', label: 'Docs and knowledge', feed: ['documentation', 'knowledge-base', 'search', 'web-scraping'] },
  { id: 'design', label: 'Design', feed: ['design', 'creative'] },
  { id: 'communication', label: 'Communication', feed: ['communication'] },
  { id: 'sales', label: 'Sales and marketing', feed: ['sales-and-marketing', 'marketing', 'commerce', 'e-commerce', 'business', 'write copy'] },
  { id: 'finance', label: 'Finance', feed: ['financial-services', 'payments'] },
  { id: 'health', label: 'Health and science', feed: ['life-sciences', 'health'] },
]

export function catalogEntryInCategory(entry: Pick<CatalogEntry, 'categories'>, categoryId: CatalogCategoryId): boolean {
  const feed = CATALOG_CATEGORIES.find((category) => category.id === categoryId)?.feed ?? []
  return entry.categories.some((name) => {
    const normalized = name.trim().toLowerCase()
    return normalized === categoryId || feed.includes(normalized)
  })
}

export const integrationCatalogListRequestSchema = z.object({
  query: z.string().trim().max(200).optional(),
  category: catalogCategoryIdSchema.optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(500).optional(),
}).strict()
export type IntegrationCatalogListRequest = z.infer<typeof integrationCatalogListRequestSchema>

export interface CatalogPage {
  entries: CatalogEntry[]
  total: number
}

export type IntegrationChangedEvent =
  | { integrationId: string; change: 'created' | 'updated' | 'removed' | 'tools' | 'facts' }
  | { change: 'list' }

export const integrationConnectionStatusSchema = z.enum(['connected', 'needs-sign-in', 'error', 'cloud-unreachable', 'needs-solus-sign-in'])
export type IntegrationConnectionStatus = z.infer<typeof integrationConnectionStatusSchema>

export const integrationConnectionSchema = z.object({
  integrationId: z.string().min(1),
  status: integrationConnectionStatusSchema,
  source: z.enum(['host', 'cloud']),
  label: z.string().nullable(),
  info: z.object({
    displayName: z.string().optional(),
    email: z.string().optional(),
    avatarUrl: z.string().optional(),
  }).nullable(),
  error: z.string().nullable(),
  updatedAt: z.string(),
})
export type IntegrationConnection = z.infer<typeof integrationConnectionSchema>

export function connectionNeedsAttention(connection: Pick<IntegrationConnection, 'status'>): boolean {
  return connection.status === 'needs-sign-in' || connection.status === 'error' || connection.status === 'needs-solus-sign-in'
}

export const integrationConnectStartResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('waiting'),
    flowId: z.string().min(1),
    url: z.string().min(1),
    input: z.enum(['callback', 'redirect-url']),
    expiresAt: z.string(),
  }),
  z.object({ kind: z.literal('token'), integrationId: z.string().min(1) }),
  z.object({ kind: z.literal('env'), integrationId: z.string().min(1), names: z.array(z.string().min(1)) }),
  z.object({ kind: z.literal('cli'), integrationId: z.string().min(1) }),
  z.object({ kind: z.literal('connected'), connection: integrationConnectionSchema }),
])
export type IntegrationConnectStartResult = z.infer<typeof integrationConnectStartResultSchema>

export const integrationConnectStartRequestSchema = z.object({
  id: z.string().min(1),
  callbackBaseUrl: z.string().min(1).max(4096).optional(),
}).strict()
export type IntegrationConnectStartRequest = z.infer<typeof integrationConnectStartRequestSchema>

export const integrationEnvValueSchema = z.object({
  name: z.union([integrationEnvNameSchema, integrationHeaderNameSchema]),
  value: z.string().max(32_768),
}).strict()
export type IntegrationEnvValue = z.infer<typeof integrationEnvValueSchema>

export const integrationConnectSubmitRequestSchema = z.object({
  flowId: z.string().min(1).optional(),
  id: z.string().min(1).optional(),
  value: z.string().trim().min(1).max(8192).optional(),
  values: z.array(integrationEnvValueSchema).max(64).optional(),
}).strict()
  .refine((request) => (request.flowId === undefined) !== (request.id === undefined), 'Give a flowId or an integration id, not both')
  .refine((request) => (request.value === undefined) !== (request.values === undefined), 'Give a value or values, not both')
  .refine((request) => request.values === undefined || request.id !== undefined, 'Environment values go with an integration id')
export type IntegrationConnectSubmitRequest = z.infer<typeof integrationConnectSubmitRequestSchema>

export const integrationConnectCancelRequestSchema = z.object({ flowId: z.string().min(1) }).strict()
export type IntegrationConnectCancelRequest = z.infer<typeof integrationConnectCancelRequestSchema>

export interface IntegrationConnectionChangedEvent {
  integrationId: string
  connection: IntegrationConnection | null
}

export interface IntegrationAuthFinishedEvent {
  flowId: string
  integrationId: string
  outcome: 'connected' | 'failed' | 'cancelled'
  message?: string
}

export interface IntegrationConnectNeeded {
  integrationId: string
  integrationName: string
  sessionId: string
}

export interface IntegrationCustomServerNeeded {
  sessionId: string
  name?: string
  url?: string
}

const SLUG_MAX_LENGTH = 40

export function integrationSlug(name: string): string {
  const slug = (name.toLowerCase().match(/[a-z0-9]+/g) ?? []).join('-').slice(0, SLUG_MAX_LENGTH).replace(/-+$/, '')
  return slug || 'integration'
}

export function integrationToolName(slug: string, tool: string): string {
  return `${slug}__${tool.replace(/[^A-Za-z0-9_-]/g, '_')}`
}
