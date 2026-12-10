
import { z } from 'zod'
import { hostRouteSchema } from './host-routes'

export const ACCESS_TOKEN_TTL_SECONDS = 8 * 60 * 60

export const HOST_ID_PATTERN = /^[a-z0-9]{16,32}$/
export const hostIdSchema = z.string().regex(HOST_ID_PATTERN)

export function hostAudience(hostId: string): string {
  return `urn:solus:host:${hostId}`
}

const HOST_AUDIENCE_PREFIX = 'urn:solus:host:'

export function hostIdOfAudience(audience: string): string | null {
  if (!audience.startsWith(HOST_AUDIENCE_PREFIX)) return null
  const hostId = audience.slice(HOST_AUDIENCE_PREFIX.length)
  return hostId.length > 0 ? hostId : null
}

export const ACCOUNT_AUDIENCE = 'urn:solus:account'

export const CONTROL_AUDIENCE = 'urn:solus:control'

export const HOST_CONTROL_TOKEN_TTL_SECONDS = 8 * 60 * 60

export const HOST_CONTROL_SCOPE = 'host:link'

export function hostClientId(hostId: string): string {
  return `host_${hostId}`
}

export const CLIENT_ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'

export const hostPublicJwkSchema = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().min(1),
  y: z.string().min(1),
  alg: z.literal('ES256').optional(),
  kid: z.string().min(1).optional(),
  use: z.literal('sig').optional(),
}).strict()
export type HostPublicJwk = z.infer<typeof hostPublicJwkSchema>

export function tokenEndpoint(directoryUrl: string): string {
  return `${new URL(directoryUrl).origin}/api/auth/oauth2/token`
}

export const TOKEN_EXCHANGE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:token-exchange'
export const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token'

export const handshakeCredentialSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('access-token'),
    token: z.string().min(1).max(16_384),
    organizationId: z.string().min(1).max(256).optional(),
  }),
  z.object({ kind: z.literal('session-token'), token: z.string().min(1).max(4096) }),
  z.object({
    kind: z.literal('share-secret'),
    secret: z.string().min(1).max(256),
    guestId: z.string().regex(/^[a-zA-Z0-9_-]{16,64}$/),
    displayName: z.string().max(80),
  }),
])
export type HandshakeCredential = z.infer<typeof handshakeCredentialSchema>

export const socketHandshakeSchema = z.object({
  credential: handshakeCredentialSchema.optional(),
  clientInstanceId: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/).optional(),
})
export type SocketHandshake = z.infer<typeof socketHandshakeSchema>

export const machineKindSchema = z.enum(['personal', 'cloud'])
export type MachineKind = z.infer<typeof machineKindSchema>

export const hostKindSchema = z.enum([...machineKindSchema.options, 'api'])
export type HostKind = z.infer<typeof hostKindSchema>

export const hostRulesSchema = z.object({
  allowsCloudHosts: z.boolean(),
})
export type HostRules = z.infer<typeof hostRulesSchema>

export const DEFAULT_HOST_RULES: HostRules = {
  allowsCloudHosts: true,
}


export const SOLUS_API_AUDIENCE = 'urn:solus:api'

export const SOLUS_API_ID_PREFIX = 'workspace:'

export function solusApiId(organizationId: string): string {
  return `${SOLUS_API_ID_PREFIX}${organizationId}`
}

export function organizationIdOfSolusApiId(id: string): string | null {
  if (!id.startsWith(SOLUS_API_ID_PREFIX)) return null
  const organizationId = id.slice(SOLUS_API_ID_PREFIX.length)
  return organizationId.length > 0 ? organizationId : null
}

export function isSolusApiId(id: string | null | undefined): boolean {
  return !!id && organizationIdOfSolusApiId(id) !== null
}

export const grantAccessSchema = z.enum(['owner', 'org-member'])
export type GrantAccess = z.infer<typeof grantAccessSchema>

export const organizationRoleSchema = z.enum(['owner', 'member'])
export type OrganizationRole = z.infer<typeof organizationRoleSchema>

export const MAX_TEAM_IDS_PER_GRANT = 32
export const MAX_DISPLAY_NAME_LENGTH = 40

export const tokenActorSchema = z.object({
  sub: z.string().min(1),
  host_id: z.string().min(1).optional(),
})
export type TokenActor = z.infer<typeof tokenActorSchema>

export const organizationMembershipClaimSchema = z.object({
  id: z.string().min(1),
  role: organizationRoleSchema,
  teamIds: z.array(z.string().min(1)).max(MAX_TEAM_IDS_PER_GRANT),
})
export type OrganizationMembershipClaim = z.infer<typeof organizationMembershipClaimSchema>

const accessTokenBaseShape = {
  iss: z.string().min(1),
  aud: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  sub: z.string().min(1),
  jti: z.string().min(1),
  iat: z.number(),
  exp: z.number(),
  client_id: z.string().min(1).optional(),
  access: grantAccessSchema.optional(),
  hostKind: hostKindSchema.optional(),
  hostOwnerUserId: z.string().min(1).optional(),
  displayName: z.string().min(1).max(MAX_DISPLAY_NAME_LENGTH).optional(),
  picture: z.string().min(1).optional(),
  email: z.string().min(1).optional(),
}

export const personAccessTokenClaimsSchema = z.object({
  ...accessTokenBaseShape,
  grant_id: z.string().min(1),
  organizations: z.array(organizationMembershipClaimSchema).optional(),
  act: z.undefined().optional(),
})
export type PersonAccessTokenClaims = z.infer<typeof personAccessTokenClaimsSchema>

const delegatedBaseShape = {
  ...accessTokenBaseShape,
  act: tokenActorSchema,
  grant_id: z.string().min(1),
  organizations: z.undefined().optional(),
}

export const delegatedAccessTokenClaimsSchema = z.union([
  z.object({
    ...delegatedBaseShape,
    access: z.literal('owner'),
    organizationId: z.undefined().optional(),
    organizationRole: z.undefined().optional(),
    teamIds: z.undefined().optional(),
  }),
  z.object({
    ...delegatedBaseShape,
    access: z.literal('org-member'),
    organizationId: z.string().min(1),
    organizationRole: organizationRoleSchema,
    teamIds: z.array(z.string().min(1)).max(MAX_TEAM_IDS_PER_GRANT),
  }),
])
export type DelegatedAccessTokenClaims = z.infer<typeof delegatedAccessTokenClaimsSchema>

export const accessTokenClaimsSchema = z.union([delegatedAccessTokenClaimsSchema, personAccessTokenClaimsSchema])
export type AccessTokenClaims = z.infer<typeof accessTokenClaimsSchema>

export function tokenAudiences(claims: Pick<AccessTokenClaims, 'aud'>): string[] {
  return Array.isArray(claims.aud) ? claims.aud : [claims.aud]
}

export function normalizeDisplayName(value: string | undefined): string | null {
  if (!value) return null
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, MAX_DISPLAY_NAME_LENGTH)
  return cleaned.length > 0 ? cleaned : null
}

const hostOperatingSystemSchema = z.enum(['macos', 'windows', 'linux'])

export const hostRegistrationSchema = z.object({
  hostId: z.string().min(1),
  issuer: z.string().min(1),
  jwksUrl: z.string().min(1),
  directoryUrl: z.string().min(1),
  generation: z.number().int().nonnegative(),
  organizationId: z.string().min(1).optional(),
  hasManagedCompute: z.boolean().optional(),
  apiUrl: z.string().min(1).optional(),
})
export type HostRegistration = z.infer<typeof hostRegistrationSchema>

export const hostTunnelSchema = z.object({
  hostname: z.string().min(1),
  proxiedPort: z.number().int().positive(),
})
export type HostTunnel = z.infer<typeof hostTunnelSchema>

export const uplinkDesiredStateSchema = z.enum(['linked', 'unlinked'])
export type UplinkDesiredState = z.infer<typeof uplinkDesiredStateSchema>

export const uplinkObservedStateSchema = z.enum(['online', 'offline', 'error'])
export type UplinkObservedState = z.infer<typeof uplinkObservedStateSchema>

export const uplinkLinkStateSchema = z.object({
  observed: uplinkObservedStateSchema,
  error: z.string().optional(),
})
export type UplinkLinkState = z.infer<typeof uplinkLinkStateSchema>


export const managedHostDesiredStateSchema = z.enum(['running', 'stopped', 'deleted'])
export type ManagedHostDesiredState = z.infer<typeof managedHostDesiredStateSchema>

export const managedHostLifecycleSchema = z.enum([
  'provisioning',
  'starting',
  'ready',
  'stopping',
  'stopped',
  'failed',
  'deleting',
])
export type ManagedHostLifecycle = z.infer<typeof managedHostLifecycleSchema>

export const directoryHostSchema = z.object({
  hostId: z.string().min(1),
  label: z.string(),
  os: hostOperatingSystemSchema.optional().catch(undefined),
  routes: z.array(hostRouteSchema),
  kind: machineKindSchema,
  ownerUserId: z.string().min(1).optional().catch(undefined),
  ownerName: z.string().min(1).optional().catch(undefined),
  organizationIds: z.array(z.string().min(1)),
  hasManagedCompute: z.boolean().optional().catch(undefined),
  managedState: managedHostLifecycleSchema.optional().catch(undefined),
})
export type DirectoryHost = z.infer<typeof directoryHostSchema>

export const directoryWorkspaceSchema = z.object({
  organizationId: z.string().min(1),
  label: z.string(),
  routes: z.array(hostRouteSchema),
  isActive: z.boolean(),
  hostRules: hostRulesSchema,
  sessionCloudSync: z.boolean().optional(),
})
export type DirectoryWorkspace = z.infer<typeof directoryWorkspaceSchema>


export const directoryResponseSchema = z.object({
  hosts: z.array(directoryHostSchema),
  workspaces: z.array(directoryWorkspaceSchema),
  managedHostCatalog: z.lazy(() => managedHostCatalogSchema).optional().catch(undefined),
  sessionCloudSync: z.boolean().optional(),
})
export type DirectoryResponse = z.infer<typeof directoryResponseSchema>

export const enrollmentTicketRequestSchema = z.object({
  organizationId: z.string().min(1).optional(),
})
export type EnrollmentTicketRequest = z.infer<typeof enrollmentTicketRequestSchema>

export const enrollmentTicketResponseSchema = z.object({
  ticket: z.string().min(1),
  expiresAt: z.number(),
  organizationId: z.string().min(1).optional(),
})
export type EnrollmentTicketResponse = z.infer<typeof enrollmentTicketResponseSchema>

export const ORGANIZATION_TICKET_PREFIX = 'org_'
export const PERSONAL_TICKET_PREFIX = 'set_'

export function isOrganizationTicket(ticket: string): boolean {
  return ticket.startsWith(ORGANIZATION_TICKET_PREFIX)
}

export function formatLinkCode(ticket: string, accountOrigin: string): string {
  return `${ticket}@${new URL(accountOrigin).host}`
}

export function parseLinkCode(code: string, fallbackOrigin: string): HostRegistrationRequest {
  const trimmed = code.trim()
  const at = trimmed.lastIndexOf('@')
  if (at < 0) {
    if (!trimmed) throw new Error('The link code is empty.')
    return { ticket: trimmed, directoryUrl: new URL(fallbackOrigin).origin }
  }
  const ticket = trimmed.slice(0, at)
  const host = trimmed.slice(at + 1)
  if (!ticket || !host || /[/\s?#]/.test(host)) throw new Error('The link code is not valid. Copy it again from Solus.')
  const hostname = host.replace(/:\d+$/, '')
  const loopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
  return { ticket, directoryUrl: new URL(`${loopback ? 'http' : 'https'}://${host}`).origin }
}

export const linkHostResponseSchema = z.object({
  tunnel: hostTunnelSchema,
  connectorToken: z.string().min(1).optional(),
  forwarderSecret: z.string().min(1).optional(),
})
export type LinkHostResponse = z.infer<typeof linkHostResponseSchema>

export const enrollHostRequestSchema = z.object({
  ticket: z.string().min(1),
  hostId: hostIdSchema,
  label: z.string().min(1).max(120),
  os: hostOperatingSystemSchema.optional(),
  address: z.string().min(1).optional(),
  proxiedPort: z.number().int().min(1).max(65535).optional(),
  publicJwk: hostPublicJwkSchema,
})
export type EnrollHostRequest = z.infer<typeof enrollHostRequestSchema>

export const enrollHostResponseSchema = z.object({
  registration: hostRegistrationSchema,
  oauthClient: z.object({ clientId: z.string().min(1) }),
  link: linkHostResponseSchema.optional(),
})
export type EnrollHostResponse = z.infer<typeof enrollHostResponseSchema>

export const managedHostStartResponseSchema = z.object({
  lifecycle: managedHostLifecycleSchema.nullable(),
})

export const managedHostStopResponseSchema = managedHostStartResponseSchema

export const managedHostRestartResponseSchema = managedHostStartResponseSchema



export const MANAGED_HOST_PACKAGE_PATTERN = /^[a-z0-9][a-z0-9+.-]{0,127}$/
export const MAX_MANAGED_HOST_PACKAGES = 64
export const MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH = 16_384
export const DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES = 15
export const MIN_MANAGED_HOST_IDLE_TIMEOUT_MINUTES = 5
export const MAX_MANAGED_HOST_IDLE_TIMEOUT_MINUTES = 1_440
export const MANAGED_HOST_IDLE_TIMEOUT_OPTIONS = [15, 30, 60, 120, 240, 0] as const

export const managedHostIdleTimeoutSchema = z.union([
  z.literal(0),
  z.number().int().min(MIN_MANAGED_HOST_IDLE_TIMEOUT_MINUTES).max(MAX_MANAGED_HOST_IDLE_TIMEOUT_MINUTES),
])

export function formatManagedHostIdleTimeout(minutes: number): string {
  if (minutes === 0) return 'Never'
  if (minutes < 60) return `${minutes} min`
  if (minutes % 60 === 0) {
    const hours = minutes / 60
    return hours === 1 ? '1 hour' : `${hours} hours`
  }
  return `${minutes} min`
}

export const managedHostSpecRequestSchema = z.object({
  size: z.string().min(1).max(64).optional(),
  packages: z
    .array(z.string().regex(MANAGED_HOST_PACKAGE_PATTERN))
    .max(MAX_MANAGED_HOST_PACKAGES)
    .optional(),
  setupScript: z.string().max(MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH).optional(),
  idleTimeoutMinutes: managedHostIdleTimeoutSchema.optional(),
})
export type ManagedHostSpecRequest = z.infer<typeof managedHostSpecRequestSchema>

export const managedHostSpecChangeRequestSchema = managedHostSpecRequestSchema
  .pick({ packages: true, setupScript: true, idleTimeoutMinutes: true })
  .strict()
export type ManagedHostSpecChangeRequest = z.infer<typeof managedHostSpecChangeRequestSchema>

export const managedHostSpecChangeResponseSchema = z.object({
  changed: z.boolean(),
})

export const managedHostSpecResponseSchema = z.object({
  size: z.string().min(1).nullable(),
  packages: z.array(z.string()),
  setupScript: z.string(),
  idleTimeoutMinutes: managedHostIdleTimeoutSchema.optional(),
})
export type ManagedHostSpecResponse = z.infer<typeof managedHostSpecResponseSchema>

export const managedHostStartRequestSchema = z.object({
  idleTimeoutMinutes: managedHostIdleTimeoutSchema.optional(),
}).strict()
export type ManagedHostStartRequest = z.infer<typeof managedHostStartRequestSchema>

export const managedHostSizeSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  detail: z.string(),
  cpus: z.number().positive().optional().catch(undefined),
  memoryGb: z.number().positive().optional().catch(undefined),
})
export type ManagedHostSize = z.infer<typeof managedHostSizeSchema>

export const managedHostCatalogSchema = z.object({
  sizes: z.array(managedHostSizeSchema),
  defaultSize: z.string().min(1).nullable(),
  supportsPackages: z.boolean(),
  supportsSetupScript: z.boolean(),
})
export type ManagedHostCatalog = z.infer<typeof managedHostCatalogSchema>

export const HOST_CLOUD_LABEL_MAX_LENGTH = 120

export const renameHostRequestSchema = z.object({
  label: z.string().trim().min(1).max(HOST_CLOUD_LABEL_MAX_LENGTH),
}).strict()
export type RenameHostRequest = z.infer<typeof renameHostRequestSchema>

export const renameHostResponseSchema = z.object({
  label: z.string().min(1),
})
export type RenameHostResponse = z.infer<typeof renameHostResponseSchema>

export const createManagedHostRequestSchema = z.object({
  organizationId: z.string().min(1),
  label: z.string().trim().min(1).max(HOST_CLOUD_LABEL_MAX_LENGTH).optional(),
  spec: managedHostSpecRequestSchema.optional(),
})
export type CreateManagedHostRequest = z.infer<typeof createManagedHostRequestSchema>

export const createManagedHostResponseSchema = z.object({
  hostId: z.string().min(1),
})

export const accountOrganizationSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string(),
  role: organizationRoleSchema,
  mayCreateManagedHost: z.boolean(),
  hostRules: hostRulesSchema,
  sessionCloudSync: z.boolean().optional(),
  namePending: z.boolean().optional().catch(undefined),
})
export type AccountOrganization = z.infer<typeof accountOrganizationSchema>

export const accountResponseSchema = z.object({
  userId: z.string().min(1),
  onboardingCompletedAt: z.number().nullable(),
  activeOrganizationId: z.string().min(1).nullable(),
  organizations: z.array(accountOrganizationSchema),
  managedHostCatalog: managedHostCatalogSchema.optional().catch(undefined),
  github: z.object({ login: z.string().nullable() }).nullable().optional().catch(undefined),
})
export type AccountResponse = z.infer<typeof accountResponseSchema>

export const WEB_TOKENS_PATH = '/api/web/tokens'
export const MAX_WEB_TOKEN_HOSTS = 64

export const webTokensRequestSchema = z.object({
  hostIds: z.array(z.string().min(1)).max(MAX_WEB_TOKEN_HOSTS),
})
export type WebTokensRequest = z.infer<typeof webTokensRequestSchema>

const webTokenSchema = z.object({ token: z.string().min(1), expiresAt: z.number() })

export const webHostTokenSchema = z.union([
  webTokenSchema.extend({ hostId: z.string().min(1) }),
  z.object({ hostId: z.string().min(1), refused: z.string().min(1) }),
])

export const webTokensResponseSchema = z.object({
  serversToken: webTokenSchema,
  hosts: z.array(webHostTokenSchema),
})
export type WebTokensResponse = z.infer<typeof webTokensResponseSchema>

export const hostOwnerIdentitySchema = z.object({
  userId: z.string().min(1),
  email: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
})
export type HostOwnerIdentity = z.infer<typeof hostOwnerIdentitySchema>

export const hostOrganizationSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string(),
  shared: z.boolean(),
  hostRules: hostRulesSchema,
  policy: z.unknown(),
  hostPolicy: z.object({ policyId: z.string().min(1), document: z.unknown() }).nullable(),
  memberUserIds: z.array(z.string().min(1)).optional(),
})
export type HostOrganization = z.infer<typeof hostOrganizationSchema>

export const hostOrganizationsResponseSchema = z.object({
  hostId: z.string().min(1),
  kind: machineKindSchema,
  owner: hostOwnerIdentitySchema.nullable(),
  organizations: z.array(hostOrganizationSchema),
  pausedWebhookIds: z.array(z.string().min(1)).optional(),
  hostOwnerOrganizationId: z.string().min(1).nullable(),
  sessionCloudSync: z.boolean().optional(),
})
export type HostOrganizationsResponse = z.infer<typeof hostOrganizationsResponseSchema>

export const hostActivityReportSchema = z.object({
  busy: z.boolean(),
  nextWakeAt: z.number().int().nonnegative().nullable(),
})
export type HostActivityReport = z.infer<typeof hostActivityReportSchema>
export const HOST_ACTIVITY_REPORT_TTL_MS = 90 * 60_000


export const agentActivityPhaseSchema = z.enum([
  'starting',
  'running',
  'waiting_for_approval',
  'waiting_for_input',
  'limited',
  'completed',
  'failed',
  'stale',
])
export type AgentActivityPhase = z.infer<typeof agentActivityPhaseSchema>

const LIVE_AGENT_ACTIVITY_PHASES: ReadonlySet<AgentActivityPhase> = new Set(['starting', 'running', 'waiting_for_approval', 'waiting_for_input', 'limited'])

export function isLiveAgentActivityPhase(phase: AgentActivityPhase): boolean {
  return LIVE_AGENT_ACTIVITY_PHASES.has(phase)
}

export function agentActivitySubtitle(activeCount: number): string {
  return activeCount > 0 ? 'Agent work in progress' : 'Agent work completed'
}

export const AGENT_ACTIVITY_MAX_ROWS = 5

export const AGENT_ACTIVITY_NAME = 'AgentActivity'

export const AGENT_ACTIVITY_STALE_AFTER_MS = 10 * 60_000

export const AGENT_ACTIVITY_IDLE_AFTER_MS = 5 * 60_000

export const agentActivityRowSchema = z.object({
  hostId: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(200),
  projectTitle: z.string().max(120),
  threadTitle: z.string().max(120),
  modelTitle: z.string().max(120),
  phase: agentActivityPhaseSchema,
  status: z.string().max(40),
  updatedAt: z.string().max(40),
  deepLink: z.string().max(600),
})
export type AgentActivityRow = z.infer<typeof agentActivityRowSchema>

export const agentActivityCardSchema = z.object({
  title: z.string().max(40),
  subtitle: z.string().max(80),
  activeCount: z.number().int().nonnegative(),
  updatedAt: z.string().max(40),
  activities: z.array(agentActivityRowSchema).max(AGENT_ACTIVITY_MAX_ROWS),
})
export type AgentActivityCard = z.infer<typeof agentActivityCardSchema>

export const apnsEnvironmentSchema = z.enum(['production', 'sandbox'])
export type ApnsEnvironment = z.infer<typeof apnsEnvironmentSchema>


export const liveActivityPushTokenSchema = z.string().regex(/^[0-9a-f]{16,400}$/)

export const liveActivityReportSchema = z.object({
  pushToken: liveActivityPushTokenSchema,
  environment: apnsEnvironmentSchema,
  generation: z.number().int().nonnegative(),
  card: agentActivityCardSchema,
  rows: z.array(agentActivityRowSchema).max(AGENT_ACTIVITY_MAX_ROWS),
})
export type LiveActivityReport = z.infer<typeof liveActivityReportSchema>


export const directoryMemberSchema = z.object({
  userId: z.string().min(1),
  name: z.string(),
  email: z.string().optional(),
  image: z.string().nullable().optional(),
  role: organizationRoleSchema,
})
export type DirectoryMember = z.infer<typeof directoryMemberSchema>

export const directoryTeamSchema = z.object({
  teamId: z.string().min(1),
  name: z.string(),
  memberUserIds: z.array(z.string().min(1)),
})
export type DirectoryTeam = z.infer<typeof directoryTeamSchema>

export const organizationDirectorySchema = z.object({
  organizationId: z.string().min(1),
  name: z.string(),
  members: z.array(directoryMemberSchema),
  teams: z.array(directoryTeamSchema),
})
export type OrganizationDirectory = z.infer<typeof organizationDirectorySchema>


export const hostLinkResponseSchema = z.object({
  hostId: z.string().min(1),
  generation: z.number().int().nonnegative(),
  desired: uplinkDesiredStateSchema,
  tunnel: hostTunnelSchema.nullable(),
  forwarderSecret: z.string().min(1).optional(),
  holdWebhooks: z.boolean().optional(),
})
export type HostLinkResponse = z.infer<typeof hostLinkResponseSchema>

export const linkHostRequestSchema = z.object({
  proxiedPort: z.number().int().min(1).max(65535),
}).strict()
export type LinkHostRequest = z.infer<typeof linkHostRequestSchema>


export const hostAddressRequestSchema = z.object({
  address: z.string().min(1).max(2048).nullable(),
}).strict()
export type HostAddressRequest = z.infer<typeof hostAddressRequestSchema>

export const hostWebhookHoldSchema = z.object({
  holdWebhooks: z.boolean(),
})
export type HostWebhookHold = z.infer<typeof hostWebhookHoldSchema>

export const hookDrainRequestSchema = z.object({})
export type HookDrainRequest = z.infer<typeof hookDrainRequestSchema>

export const lostWebhookRequestsSchema = z.record(z.string().min(1), z.number().int().nonnegative())
export type LostWebhookRequests = z.infer<typeof lostWebhookRequestsSchema>

export const hookDrainResponseSchema = z.object({
  lost: lostWebhookRequestsSchema,
})
export type HookDrainResponse = z.infer<typeof hookDrainResponseSchema>


export const LINK_CODE_ENV = 'SOLUS_LINK_CODE'
export const MACHINE_ADDRESS_ENV = 'SOLUS_MACHINE_ADDRESS'
export const HOST_ID_ENV = 'SOLUS_HOST_ID'


export const DELEGATION_TOKEN_TTL_SECONDS = 8 * 60 * 60

export const hostDelegationTokenRequestSchema = z.object({
  userId: z.string().min(1),
  organizationId: z.string().min(1).optional(),
  resource: z.string().min(1).refine(
    (resource) => resource === SOLUS_API_AUDIENCE || resource === ACCOUNT_AUDIENCE || hostIdOfAudience(resource) !== null,
    'The Solus API, the account plane, or one host.',
  ),
})
export type HostDelegationTokenRequest = z.infer<typeof hostDelegationTokenRequestSchema>

export const hostDelegationTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int().positive(),
})
export type HostDelegationTokenResponse = z.infer<typeof hostDelegationTokenResponseSchema>

export const hostDelegationOrganizationSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string(),
  role: organizationRoleSchema,
})
export type HostDelegationOrganization = z.infer<typeof hostDelegationOrganizationSchema>

export const hostDelegationSchema = z.object({
  userId: z.string().min(1),
  clientId: z.string().min(1).nullable(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  organizations: z.array(hostDelegationOrganizationSchema),
})
export type HostDelegation = z.infer<typeof hostDelegationSchema>

export const hostDelegationsResponseSchema = z.object({
  delegations: z.array(hostDelegationSchema),
})
export type HostDelegationsResponse = z.infer<typeof hostDelegationsResponseSchema>

export const delegationRefusalSchema = z.enum([
  'host_not_registered',
  'no_delegation',
  'grant_revoked',
  'not_the_owner',
  'not_a_member',
  'host_not_in_organization',
  'host_not_reachable',
  'host_outside_organization',
  'host_not_ready',
])
export type DelegationRefusalCode = z.infer<typeof delegationRefusalSchema>

export const delegationRefusalBodySchema = z.object({
  error: z.string(),
  error_description: z.string().optional(),
  solus_refusal: delegationRefusalSchema.optional(),
})

export const uplinkErrorCodeSchema = z.enum([
  'invalid_request',
  'unauthorized',
  'invalid_ticket',
  'invalid_host_credential',
  'cross_origin',
  'host_not_found',
  'not_a_member',
  'organization_not_found',
  'rate_limited',
  'tunnel_provisioning_failed',
  'tunnel_not_configured',
  'host_not_linked',
  'hook_inbox_unavailable',
  'tunnel_account_limit',
  'managed_hosts_not_configured',
  'managed_provisioning_failed',
  'machine_address_invalid',
  'refused_by_host_policy',
  'workspace_not_configured',
  'host_not_in_organization',
  'invalid_user_grant',
  'settings_conflict',
  'settings_generation_changed',
  'not_settings_manager',
  'push_not_configured',
  'push_delivery_failed',
  'acting_host_is_target',
  'outside_delegation',
])
export type UplinkErrorCode = z.infer<typeof uplinkErrorCodeSchema>

export const uplinkErrorBodySchema = z.object({
  error: uplinkErrorCodeSchema.or(z.string()),
  message: z.string().optional(),
})


export interface HostRegistrationRequest {
  ticket: string
  directoryUrl: string
  address?: string
}

export const hostRegistrationStatusSchema = z.discriminatedUnion('registered', [
  z.object({ registered: z.literal(false) }),
  z.object({
    registered: z.literal(true),
    registration: hostRegistrationSchema,
    owner: hostOwnerIdentitySchema.nullable(),
  }),
])
export type HostRegistrationStatus = z.infer<typeof hostRegistrationStatusSchema>

export const hostLinkStatusSchema = z.discriminatedUnion('linked', [
  z.object({ linked: z.literal(false), error: z.string().optional() }),
  z.object({
    linked: z.literal(true),
    tunnel: hostTunnelSchema,
    reach: z.enum(['tunnel', 'direct']).optional(),
    state: uplinkLinkStateSchema,
  }),
])
export type HostLinkStatus = z.infer<typeof hostLinkStatusSchema>

export const uplinkStatusSchema = z.object({
  registration: hostRegistrationStatusSchema,
  link: hostLinkStatusSchema,
})
export type UplinkStatus = z.infer<typeof uplinkStatusSchema>


export interface UplinkEnrollmentTicket extends EnrollmentTicketResponse {
  directoryUrl: string
}

export interface UplinkDirectory {
  directoryUrl: string
  hosts: DirectoryHost[]
  workspaces: DirectoryWorkspace[]
  sessionCloudSync?: boolean
}
