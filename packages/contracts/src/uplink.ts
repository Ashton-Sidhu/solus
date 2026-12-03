/**
 * Personal Uplink — the public contract between a Solus host, its clients, and the
 * Solus control plane (docs/plans/personal-uplink.md). The schemas are the contract:
 * every side decodes with them and derives its types from them, so the wire cannot
 * drift from the code. The control plane keeps a verbatim copy of this file
 * (`bun run contracts:sync` there); this file must therefore import nothing but zod.
 * Nothing here is a secret and nothing is a constant of one deployment: issuer, JWKS,
 * and directory URLs reach the host in `HostRegistration` when it registers.
 */

import { z } from 'zod'
import { hostRouteSchema } from './host-routes'

/**
 * A person's access token lives eight hours (plans/010-standard-oauth.md): the account
 * plane is an OAuth 2.1 authorization server, hosts and the Solus API check its JWT
 * access tokens offline, and a token's life is how long removal takes to reach them.
 * The account plane's own routes check the grant on every call, so a sign-out ends a
 * token there at once. A short life made every client and every host delegation
 * refresh, and the account plane re-check standing, many times a day for nothing.
 */
export const ACCESS_TOKEN_TTL_SECONDS = 8 * 60 * 60

/**
 * The resource (RFC 8707) of one host: the `aud` of an access token for it. A host
 * refuses a token for another host, so a token one host received cannot open another.
 */
export function hostAudience(hostId: string): string {
  return `urn:solus:host:${hostId}`
}

const HOST_AUDIENCE_PREFIX = 'urn:solus:host:'

/** The host an audience names, or null when it names no host. */
export function hostIdOfAudience(audience: string): string | null {
  if (!audience.startsWith(HOST_AUDIENCE_PREFIX)) return null
  const hostId = audience.slice(HOST_AUDIENCE_PREFIX.length)
  return hostId.length > 0 ? hostId : null
}

/** The resource of the account plane's own routes a host calls as a person (connections). */
export const ACCOUNT_AUDIENCE = 'urn:solus:account'

/**
 * The resource of the control plane's host routes (`/v1/hosts/:hostId/...`): what a
 * host's own access token is for. The host gets it with the client credentials grant
 * and its host credential (docs/adr/0001-standard-authentication.md §2.2 rule 8). It
 * is never a person's token and never a delegated one.
 */
export const CONTROL_AUDIENCE = 'urn:solus:control'

/**
 * A host's control token lives eight hours. Removal does not wait for it to end: every
 * host route checks the host's registration and its client in the database.
 */
export const HOST_CONTROL_TOKEN_TTL_SECONDS = 8 * 60 * 60

/** The one scope a host's own access token has: the host's own routes (its registration, organizations, and link). */
export const HOST_CONTROL_SCOPE = 'host:link'

/** A host's OAuth client id. One client per host: registering again replaces it. */
export function hostClientId(hostId: string): string {
  return `host_${hostId}`
}

/** RFC 7523 §2.2: a client authenticates at the token endpoint with a signed JWT. */
export const CLIENT_ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'

/**
 * The public half of a host credential (RFC 7517): an ES256 key on P-256. The host
 * makes the key pair and keeps the private half; the control plane registers only
 * this half as the host client's `jwks`.
 */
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

/**
 * Where a host trades a person's access token for its own delegated tokens (token
 * exchange, RFC 8693) and refreshes them: the account plane's OAuth token endpoint.
 */
export function tokenEndpoint(directoryUrl: string): string {
  return `${new URL(directoryUrl).origin}/api/auth/oauth2/token`
}

/** The RFC 8693 grant and token types a host uses. */
export const TOKEN_EXCHANGE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:token-exchange'
export const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token'

/**
 * A socket's one credential, in its handshake (plan §3 rule 4). The server builds the
 * principal from it directly:
 * - `access-token`: a person's token for this host, or a host's delegated token; with
 *   the organization the connection works in when the token lists several;
 * - `session-token`: a device paired on the local network;
 * - `share-secret`: a guest of a share link, with the id its page keeps and the name it typed.
 */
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

/** A socket's handshake: its one credential, and the client instance. */
export const socketHandshakeSchema = z.object({
  credential: handshakeCredentialSchema.optional(),
  clientInstanceId: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/).optional(),
})
export type SocketHandshake = z.infer<typeof socketHandshakeSchema>

/**
 * What a machine is (plans/034-one-cloud-machine-kind.md §2). A `personal` machine is a
 * person's own: the desktop app's host, or a standalone server that a person pairs or
 * links to their account. A `cloud` machine is one that a control plane registered for
 * one organization's work: Solus made it through a compute provider, or an operator
 * started it with an organization link code. A registration that names an organization
 * is a cloud machine's (`hostRegistrationSchema`); nothing else sets the kind, and it
 * never changes.
 */
export const machineKindSchema = z.enum(['personal', 'cloud'])
export type MachineKind = z.infer<typeof machineKindSchema>

/**
 * What a token admits to, and what a server process is: a machine of one kind, or
 * `api`, the Solus API service that serves every organization
 * (docs/plans/cloud-service-model.md). `api` is never a machine: the directory lists
 * the service apart from the machines (`directoryWorkspaceSchema`).
 */
export const hostKindSchema = z.enum([...machineKindSchema.options, 'api'])
export type HostKind = z.infer<typeof hostKindSchema>

/**
 * An organization's host rules (organization-scope §3.1): which machines its members'
 * agents run on. `allowsCloudHosts` is about its cloud machines; `allowsPersonalHosts`
 * is about every personal machine that a member shares with it. Owners set them in
 * the cloud console. They are not policy: what work may do is the organization's
 * policy document (plans/030, `policy.ts`).
 */
export const hostRulesSchema = z.object({
  allowsCloudHosts: z.boolean(),
  allowsPersonalHosts: z.boolean(),
})
export type HostRules = z.infer<typeof hostRulesSchema>

/** An organization that never set its host rules. */
export const DEFAULT_HOST_RULES: HostRules = {
  allowsCloudHosts: true,
  allowsPersonalHosts: true,
}

// ── Workspace service ────────────────────────────────────────────────────────

/** The resource of the Solus API: the `aud` of every token for it. The organization rides in the claims. */
export const SOLUS_API_AUDIENCE = 'urn:solus:api'

/** The id of an organization's workspace service: `workspace:<organizationId>`. A grant for the service names it, and a client keys its connection by it. */
export const SOLUS_API_ID_PREFIX = 'workspace:'

export function solusApiId(organizationId: string): string {
  return `${SOLUS_API_ID_PREFIX}${organizationId}`
}

/** The organization behind a workspace service id, or null when the id is a machine's. */
export function organizationIdOfSolusApiId(id: string): string | null {
  if (!id.startsWith(SOLUS_API_ID_PREFIX)) return null
  const organizationId = id.slice(SOLUS_API_ID_PREFIX.length)
  return organizationId.length > 0 ? organizationId : null
}

/** Whether a connection id names a workspace service rather than a machine. */
export function isSolusApiId(id: string | null | undefined): boolean {
  return !!id && organizationIdOfSolusApiId(id) !== null
}

/**
 * What the token says about the subject's standing on the host
 * (docs/plans/multiplayer-sharing.md §3.2). `owner` is the personal host's owner;
 * `org-member` a member of an organization the host belongs to. A guest holds no
 * token: a share link's secret admits them (docs/plans/host-sharing.md §4.1).
 */
export const grantAccessSchema = z.enum(['owner', 'org-member'])
export type GrantAccess = z.infer<typeof grantAccessSchema>

export const organizationRoleSchema = z.enum(['owner', 'member'])
export type OrganizationRole = z.infer<typeof organizationRoleSchema>

/** A subject may be in many teams; the claim stays small. */
export const MAX_TEAM_IDS_PER_GRANT = 32
/** A typed display name: trimmed, no control characters, 1–40 characters. */
export const MAX_DISPLAY_NAME_LENGTH = 40

/**
 * The actor of a delegated token (RFC 8693 §4.1): the host that acts for the person
 * the token names. A delegated token is what a host holds for a
 * person's work after their clients closed.
 */
export const tokenActorSchema = z.object({
  /** The acting host's OAuth client id. */
  sub: z.string().min(1),
  /** The acting host. */
  host_id: z.string().min(1).optional(),
})
export type TokenActor = z.infer<typeof tokenActorSchema>

/** One organization in an access token: the person's role and teams there (ADR 0001 §6.4). */
export const organizationMembershipClaimSchema = z.object({
  id: z.string().min(1),
  role: organizationRoleSchema,
  teamIds: z.array(z.string().min(1)).max(MAX_TEAM_IDS_PER_GRANT),
})
export type OrganizationMembershipClaim = z.infer<typeof organizationMembershipClaimSchema>

/** The claims of every access token (RFC 9068) the account plane issues. ES256; `kid` in the header. */
const accessTokenBaseShape = {
  iss: z.string().min(1),
  /** `hostAudience(hostId)` for a host token (a client's own, or another host a host reaches); `[ACCOUNT_AUDIENCE, SOLUS_API_AUDIENCE]` for a client's token for our servers; a delegated token names either of the last two. */
  aud: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  /** The account's user id. */
  sub: z.string().min(1),
  jti: z.string().min(1),
  iat: z.number(),
  /** ≤ iat + ACCESS_TOKEN_TTL_SECONDS. */
  exp: z.number(),
  /** The OAuth client the token was issued to. */
  client_id: z.string().min(1).optional(),
  access: grantAccessSchema.optional(),
  hostKind: hostKindSchema.optional(),
  /** Personal hosts only: the account that linked the host. */
  hostOwnerUserId: z.string().min(1).optional(),
  /** The account name. */
  displayName: z.string().min(1).max(MAX_DISPLAY_NAME_LENGTH).optional(),
  picture: z.string().min(1).optional(),
  /** The account's verified email, for Insights attribution (§6.1). Metadata, never an authorization key. */
  email: z.string().min(1).optional(),
}

/**
 * A person's token: a Solus client got it with its refresh token
 * (docs/adr/0001-standard-authentication.md §3.1). The provider owns `sub`,
 * `client_id`, and `scope`; the membership facts are Solus's own claims.
 */
export const personAccessTokenClaimsSchema = z.object({
  ...accessTokenBaseShape,
  /** The client grant (one sign-in of one Solus client) the token comes from; revoking it stops new tokens. */
  grant_id: z.string().min(1),
  /**
   * The person's memberships that apply to the audience (ADR 0001 §6.4). For a host,
   * the organizations the host is shared with or managed for; for the Solus API, all
   * of them. A connection names one, and the server admits it only when the token lists it.
   */
  organizations: z.array(organizationMembershipClaimSchema).optional(),
  act: z.undefined().optional(),
})
export type PersonAccessTokenClaims = z.infer<typeof personAccessTokenClaimsSchema>

/** What every delegated token (RFC 8693) has: the acting host, and the client grant it was made from. */
const delegatedBaseShape = {
  ...accessTokenBaseShape,
  /** Delegated tokens only: the host acting for the person (token exchange). */
  act: tokenActorSchema,
  /** The client grant the host's delegation was made from; when it is revoked, the delegation ends (ADR 0001 §2.2 rule 6). */
  grant_id: z.string().min(1),
  organizations: z.undefined().optional(),
}

/**
 * A delegated token (RFC 8693): what a host holds to act for a person after their
 * clients closed. Its scope is the person's own host (`access: 'owner'`, no
 * organization) or one organization (`org-member`, with the person's standing
 * there). The acting host is in `act`.
 */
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
    /** Teams of this person inside that organization. */
    teamIds: z.array(z.string().min(1)).max(MAX_TEAM_IDS_PER_GRANT),
  }),
])
export type DelegatedAccessTokenClaims = z.infer<typeof delegatedAccessTokenClaimsSchema>

/** Any access token of the account plane: a delegated one when it has `act`, else a person's. */
export const accessTokenClaimsSchema = z.union([delegatedAccessTokenClaimsSchema, personAccessTokenClaimsSchema])
export type AccessTokenClaims = z.infer<typeof accessTokenClaimsSchema>

/** Every audience a token names. */
export function tokenAudiences(claims: Pick<AccessTokenClaims, 'aud'>): string[] {
  return Array.isArray(claims.aud) ? claims.aud : [claims.aud]
}

/** Trims, strips control characters, and bounds a typed name; null when nothing usable remains. */
export function normalizeDisplayName(value: string | undefined): string | null {
  if (!value) return null
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, MAX_DISPLAY_NAME_LENGTH)
  return cleaned.length > 0 ? cleaned : null
}

const hostOperatingSystemSchema = z.enum(['macos', 'windows', 'linux'])

/**
 * The host's identity at the account plane (docs/adr/0001-standard-authentication.md
 * §2.2 rule 8): the non-secret record a host keeps from its registration until its
 * owner deletes it. Its key is kept apart, in the secret store. Identity, delegations,
 * account reads, organizations, and the directory need this record only, never the link.
 */
export const hostRegistrationSchema = z.object({
  hostId: z.string().min(1),
  issuer: z.string().min(1),
  jwksUrl: z.string().min(1),
  /** Origin of the `/v1` API the host calls with its own control token. */
  directoryUrl: z.string().min(1),
  /** Advances on every registration and delete. A host with an older value is superseded. */
  generation: z.number().int().nonnegative(),
  /**
   * Cloud machines only: the one organization the machine works for. A registration
   * that names one is a cloud machine's; no other one carries it.
   */
  organizationId: z.string().min(1).optional(),
  /**
   * The control plane operates this cloud machine's compute through a provider: it
   * starts, stops, and updates the machine. Absent on a machine that its operator runs.
   * An operation fact only: the kind, not this, decides every security rule.
   */
  hasManagedCompute: z.boolean().optional(),
  /**
   * The Solus API the account plane names for organization records, fixed when the
   * host registered. Delivery and organization records go only here, so a changed
   * setting cannot move records or queued delivery (organization-vms §5).
   */
  apiUrl: z.string().min(1).optional(),
})
export type HostRegistration = z.infer<typeof hostRegistrationSchema>

/**
 * How the internet reaches a linked host (ADR 0001 §2.2 rule 9): a personal host through
 * cloudflared, a cloud machine at its own address. Infrastructure only: nothing proves
 * an identity with it.
 */
export const hostTunnelSchema = z.object({
  /** `h-<hostId>.<tunnelDomain>`, or a cloud machine's own address; the route is `https://` + this. */
  hostname: z.string().min(1),
  /** Loopback port the connector forwards to; never a trusted requester. */
  proxiedPort: z.number().int().positive(),
})
export type HostTunnel = z.infer<typeof hostTunnelSchema>

export const uplinkDesiredStateSchema = z.enum(['linked', 'unlinked'])
export type UplinkDesiredState = z.infer<typeof uplinkDesiredStateSchema>

/** What the host's own connector reports; never leaves the host. */
export const uplinkObservedStateSchema = z.enum(['online', 'offline', 'error'])
export type UplinkObservedState = z.infer<typeof uplinkObservedStateSchema>

export const uplinkLinkStateSchema = z.object({
  observed: uplinkObservedStateSchema,
  error: z.string().optional(),
})
export type UplinkLinkState = z.infer<typeof uplinkLinkStateSchema>

// ── Managed hosts (docs/plans/managed-hosts.md) ──────────────────────────────

/**
 * What the control plane wants of a managed host's compute. `deleted` is terminal:
 * the record stays only until every cloud resource is confirmed gone.
 */
export const managedHostDesiredStateSchema = z.enum(['running', 'stopped', 'deleted'])
export type ManagedHostDesiredState = z.infer<typeof managedHostDesiredStateSchema>

/**
 * What a person sees. Derived on every read from the provider's machine state and the
 * link; nothing stores it. A machine that is not yet started is `starting`, not `ready`.
 */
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

/**
 * One machine in `GET /v1/hosts`: the tunnel route only; the client learns the other
 * routes from the host itself and from its own network (docs/plans/host-routes.md D1).
 * The workspace service is never a row here (`directoryWorkspaceSchema`). `routes` is
 * empty until the host is linked, and every route listed resolves: a client given a
 * name before its DNS record exists keeps "no such name" after it does.
 */
export const directoryHostSchema = z.object({
  hostId: z.string().min(1),
  installationId: z.string().min(1),
  label: z.string(),
  os: hostOperatingSystemSchema.optional().catch(undefined),
  routes: z.array(hostRouteSchema),
  kind: machineKindSchema,
  /** The account that linked a personal host; absent on a cloud machine. */
  ownerUserId: z.string().min(1).optional().catch(undefined),
  /** The owner's display name, so a shared host's row can say whose machine it is without a directory read. */
  ownerName: z.string().min(1).optional().catch(undefined),
  /**
   * The organizations whose members may reach this host through grants: the ones a
   * personal host is shared with, or the one a cloud machine works for (§3.1, R15).
   */
  organizationIds: z.array(z.string().min(1)),
  /**
   * The control plane operates this cloud machine's compute through a provider, so the
   * machine has a lifecycle that a member can start and stop. Absent on a personal host
   * and on a cloud machine that its operator runs.
   */
  hasManagedCompute: z.boolean().optional().catch(undefined),
  /**
   * Only with `hasManagedCompute`: what the control plane knows of the compute. A client
   * dials a `ready` host and shows the rest as a state.
   */
  managedState: managedHostLifecycleSchema.optional().catch(undefined),
})
export type DirectoryHost = z.infer<typeof directoryHostSchema>

/**
 * One organization's workspace service in `GET /v1/hosts`, listed apart from the
 * machines (docs/plans/workspace-and-machines.md §4): a cloud service where the
 * organization's records live, never a host and never a place work runs. `routes` is
 * the one tunnel to the service every organization shares. `isActive` marks the
 * organization the caller is working in: the active organization of their account
 * session, or the first by name when none is chosen. Exactly one entry carries it.
 */
export const directoryWorkspaceSchema = z.object({
  organizationId: z.string().min(1),
  label: z.string(),
  routes: z.array(hostRouteSchema),
  isActive: z.boolean(),
  /** The organization's host rules, so a client can show them beside its content. */
  hostRules: hostRulesSchema,
  /**
   * `false`: the organization's policy keeps the conversations of its sessions
   * on their hosts (`sessions.limits.sessionCloudSync`), or the control plane
   * keeps no session copies (`DirectoryResponse.sessionCloudSync`). A client then reads
   * these sessions from their hosts, and not from this service
   * (`client-core/src/session-home.ts`). Absent means `true`.
   */
  sessionCloudSync: z.boolean().optional(),
})
export type DirectoryWorkspace = z.infer<typeof directoryWorkspaceSchema>

// ── `/v1` request and response bodies ────────────────────────────────────────

export const directoryResponseSchema = z.object({
  hosts: z.array(directoryHostSchema),
  workspaces: z.array(directoryWorkspaceSchema),
  /**
   * The sizes a new cloud machine may have: only in the answer to a host that reads the
   * directory for a person with its delegated token, so the cloud machine tools know
   * them without `GET /v1/account` (plans/035-cloud-machine-tools.md §4).
   */
  managedHostCatalog: z.lazy(() => managedHostCatalogSchema).optional().catch(undefined),
  /**
   * `false`: this control plane keeps no session copies (its deployment config
   * `SESSION_CLOUD_SYNC`), so every host keeps its conversations to itself and a
   * client reads them from their hosts. Absent means `true`.
   */
  sessionCloudSync: z.boolean().optional(),
})
export type DirectoryResponse = z.infer<typeof directoryResponseSchema>

/**
 * `POST /v1/enrollment-tickets` body. With an organization, the ticket registers the
 * machine that redeems it as a cloud machine of that organization. The account must
 * be a member of it when the ticket is issued and again when it is redeemed. An
 * absent body issues a personal account link.
 */
export const enrollmentTicketRequestSchema = z.object({
  organizationId: z.string().min(1).optional(),
})
export type EnrollmentTicketRequest = z.infer<typeof enrollmentTicketRequestSchema>

export const enrollmentTicketResponseSchema = z.object({
  /** One use, ten minutes. Handed to the host over an already-trusted local connection. */
  ticket: z.string().min(1),
  expiresAt: z.number(),
  /** The organization whose cloud machine the ticket registers; absent for a personal link. */
  organizationId: z.string().min(1).optional(),
})
export type EnrollmentTicketResponse = z.infer<typeof enrollmentTicketResponseSchema>

/**
 * The desktop app opened a link code (`solus://link`), before the person confirms the
 * link there. No account: the ticket is the proof. It never spends the ticket, so the
 * page that issued the code can say "Solus is open on <machine>" (one-page-onboarding §3.4).
 */
export const enrollmentTicketOpenedRequestSchema = z.object({
  ticket: z.string().min(1),
  machineName: z.string().trim().min(1).max(120),
})
export type EnrollmentTicketOpenedRequest = z.infer<typeof enrollmentTicketOpenedRequestSchema>

export const enrollmentTicketStateRequestSchema = z.object({ ticket: z.string().min(1) })
export type EnrollmentTicketStateRequest = z.infer<typeof enrollmentTicketStateRequestSchema>

/**
 * Where a link code is: `waiting` until a desktop app opens it, `opened` after, `used`
 * once a host registered with it, `expired` after its ten minutes. `account` names the
 * person who issued it, so the app that opened it says whose account it links to.
 */
export const enrollmentTicketStateResponseSchema = z.object({
  state: z.enum(['waiting', 'opened', 'used', 'expired']),
  machineName: z.string().optional(),
  account: z.object({ email: z.string(), organizationName: z.string().optional() }).optional(),
})
export type EnrollmentTicketStateResponse = z.infer<typeof enrollmentTicketStateResponseSchema>

/**
 * The prefix of a ticket that registers a cloud machine of one organization. A personal
 * ticket starts with `set_`. The host reads the kind from the code, so it can refuse
 * an organization code on a server that holds work before it spends the one-use ticket.
 * The control plane decides by its own record of the ticket, never by the prefix.
 */
export const ORGANIZATION_TICKET_PREFIX = 'org_'
export const PERSONAL_TICKET_PREFIX = 'set_'

export function isOrganizationTicket(ticket: string): boolean {
  return ticket.startsWith(ORGANIZATION_TICKET_PREFIX)
}

/**
 * The code a person copies to link a host: the ticket and the account plane that
 * issued it, as `<ticket>@<host>`. The account plane is https, except on loopback
 * for development. One string carries everything `solus setup --link` needs.
 */
export function formatLinkCode(ticket: string, accountOrigin: string): string {
  return `${ticket}@${new URL(accountOrigin).host}`
}

/** A link code split into its ticket and account origin; a bare ticket keeps `fallbackOrigin`. Throws on anything else. */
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

export const enrollHostRequestSchema = z.object({
  ticket: z.string().min(1),
  installationId: z.string().min(1),
  label: z.string().min(1).max(120),
  os: hostOperatingSystemSchema.optional(),
  /**
   * The machine's own HTTPS address, as its operator gave it (`solus setup --address`):
   * the internet reaches the host there, and it gets no tunnel. Absent, the host is
   * reached through a tunnel. Absent also for a machine with managed compute, whose
   * address the control plane has from its provider.
   */
  address: z.string().min(1).optional(),
  /** The public half of the host credential the host made for this registration (ADR 0001 §3.4). Each registration has a new one. */
  publicJwk: hostPublicJwkSchema,
})
export type EnrollHostRequest = z.infer<typeof enrollHostRequestSchema>

/**
 * `POST /v1/hosts/enroll` answers the registration (ADR 0001 §2.2 rule 8). It makes no
 * tunnel: a personal host is reached on its local network, by pairing, or after its
 * owner links it (`POST /v1/hosts/:hostId/link`). An organization ticket answers a
 * registration that names the organization. The link call then answers the machine's
 * own address when it has one, and a tunnel when it has none.
 */
export const enrollHostResponseSchema = z.object({
  registration: hostRegistrationSchema,
  /**
   * The host's OAuth client: a confidential client of the account plane with
   * `private_key_jwt` and the key the request sent. With it the host gets its own
   * access tokens (client credentials) and acts for the people who work on it (token
   * exchange). There is no secret: the host proves itself with its key.
   */
  oauthClient: z.object({ clientId: z.string().min(1) }),
})
export type EnrollHostResponse = z.infer<typeof enrollHostResponseSchema>

/** `POST /v1/hosts/<hostId>/start`: the lifecycle a managed host is in after a
 *  member asked it to run. The client waits for the directory to say `ready`. */
export const managedHostStartResponseSchema = z.object({
  lifecycle: managedHostLifecycleSchema.nullable(),
})

/** `POST /v1/hosts/<hostId>/stop`: the lifecycle a managed host is in after a member
 *  asked it to stop. The machine keeps its disk; `start` brings it back. */
export const managedHostStopResponseSchema = managedHostStartResponseSchema

/** `POST /v1/hosts/<hostId>/restart`: the lifecycle a running managed host is in after a
 *  member asked its service to restart. The machine and its disk stay; the client waits
 *  for the directory to say `ready` again. A host not wanted running answers 404. */
export const managedHostRestartResponseSchema = managedHostStartResponseSchema

/* `DELETE /v1/hosts/<hostId>/machine`: an organization owner destroys the managed host's
 * machine and its rows, after its registration ends. `204` with no body. A failure part-way
 * answers `502 managed_provisioning_failed` and leaves the host `deleting`; the same call
 * again finishes it. `DELETE /v1/hosts/<hostId>` only ends a registration. */

// ── Managed host specs and the size catalog ─────────────────────────────────

/** An apt package name, as Debian allows it; nothing a shell could read as more. */
export const MANAGED_HOST_PACKAGE_PATTERN = /^[a-z0-9][a-z0-9+.-]{0,127}$/
export const MAX_MANAGED_HOST_PACKAGES = 64
/** 16 KiB: a setup script, not a payload. */
export const MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH = 16_384
/** Default minutes of inactivity before a managed cloud host sleeps. */
export const DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES = 15
export const MIN_MANAGED_HOST_IDLE_TIMEOUT_MINUTES = 5
export const MAX_MANAGED_HOST_IDLE_TIMEOUT_MINUTES = 1_440
/** Preset inactivity sleep choices in minutes (`0` disables inactivity sleep). */
export const MANAGED_HOST_IDLE_TIMEOUT_OPTIONS = [15, 30, 60, 120, 240, 0] as const

/** Minutes of inactivity before a managed host sleeps; `0` disables inactivity sleep. */
export const managedHostIdleTimeoutSchema = z.union([
  z.literal(0),
  z.number().int().min(MIN_MANAGED_HOST_IDLE_TIMEOUT_MINUTES).max(MAX_MANAGED_HOST_IDLE_TIMEOUT_MINUTES),
])

/** Human label for an inactivity timeout in minutes. */
export function formatManagedHostIdleTimeout(minutes: number): string {
  if (minutes === 0) return 'Never'
  if (minutes < 60) return `${minutes} min`
  if (minutes % 60 === 0) {
    const hours = minutes / 60
    return hours === 1 ? '1 hour' : `${hours} hours`
  }
  return `${minutes} min`
}

/**
 * What a person asks of a managed host: a generic Linux machine. Every field is
 * optional: an absent size is the catalog's default, so "create a host" with nothing
 * chosen makes the generic one. Where the machine runs is Solus Cloud's business, not
 * part of the spec. Packages are installed, then the setup script is run, after the
 * Solus release is installed and before the server starts, on the first boot after
 * either changes. A failed setup keeps the host from starting.
 */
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

/**
 * `PATCH /v1/hosts/<hostId>/spec` with the account session: an organization owner changes
 * a managed host's packages, setup script, or inactivity timeout. The size is the machine's
 * own and is not part of a change. An absent field keeps its value; `packages: []` or
 * `setupScript: ""` clears it. The new spec applies on the host's next boot, and a running
 * host restarts after the answer to take it.
 */
export const managedHostSpecChangeRequestSchema = managedHostSpecRequestSchema
  .pick({ packages: true, setupScript: true, idleTimeoutMinutes: true })
  .strict()
export type ManagedHostSpecChangeRequest = z.infer<typeof managedHostSpecChangeRequestSchema>

/** Whether the change asked for anything new; `false` changed nothing and restarts nothing. */
export const managedHostSpecChangeResponseSchema = z.object({
  changed: z.boolean(),
})

/**
 * `GET /v1/hosts/<hostId>/spec`: an organization owner reads a managed host's spec, for
 * the edit card of `update_host` (plans/035-cloud-machine-tools.md §4). `size`
 * is the catalog id; null when the machine has none recorded.
 */
export const managedHostSpecResponseSchema = z.object({
  size: z.string().min(1).nullable(),
  packages: z.array(z.string()),
  setupScript: z.string(),
  idleTimeoutMinutes: managedHostIdleTimeoutSchema.optional(),
})
export type ManagedHostSpecResponse = z.infer<typeof managedHostSpecResponseSchema>

/** Optional body for `POST /v1/hosts/<hostId>/start` to set the inactivity timeout when starting. */
export const managedHostStartRequestSchema = z.object({
  idleTimeoutMinutes: managedHostIdleTimeoutSchema.optional(),
}).strict()
export type ManagedHostStartRequest = z.infer<typeof managedHostStartRequestSchema>

/** One size a managed host may have. CPU and memory are absent when the machine grows on its own. */
export const managedHostSizeSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  detail: z.string(),
  cpus: z.number().positive().optional().catch(undefined),
  memoryGb: z.number().positive().optional().catch(undefined),
})
export type ManagedHostSize = z.infer<typeof managedHostSizeSchema>

/**
 * What a new managed host may be: its sizes, the default first, and whether packages
 * and a setup script are offered. No sizes when Solus Cloud cannot make hosts. A picker
 * with one size has nothing to ask.
 */
export const managedHostCatalogSchema = z.object({
  sizes: z.array(managedHostSizeSchema),
  defaultSize: z.string().min(1).nullable(),
  supportsPackages: z.boolean(),
  supportsSetupScript: z.boolean(),
})
export type ManagedHostCatalog = z.infer<typeof managedHostCatalogSchema>

/** The longest name a host can have in the Solus Cloud directory. */
export const HOST_CLOUD_LABEL_MAX_LENGTH = 120

/**
 * `PATCH /v1/hosts/<hostId>` with the account session: its owner renames a personal host,
 * or any member of its organization renames a cloud machine.
 */
export const renameHostRequestSchema = z.object({
  label: z.string().trim().min(1).max(HOST_CLOUD_LABEL_MAX_LENGTH),
}).strict()
export type RenameHostRequest = z.infer<typeof renameHostRequestSchema>

export const renameHostResponseSchema = z.object({
  label: z.string().min(1),
})
export type RenameHostResponse = z.infer<typeof renameHostResponseSchema>

/** `POST /v1/hosts` with the account session: a member creates a cloud machine of the
 *  organization on the deployment's compute provider. The label defaults to a generated
 *  two-noun name; an absent spec is the default one. */
export const createManagedHostRequestSchema = z.object({
  organizationId: z.string().min(1),
  label: z.string().trim().min(1).max(HOST_CLOUD_LABEL_MAX_LENGTH).optional(),
  spec: managedHostSpecRequestSchema.optional(),
})
export type CreateManagedHostRequest = z.infer<typeof createManagedHostRequestSchema>

export const createManagedHostResponseSchema = z.object({
  hostId: z.string().min(1),
})

/** One organization of the signed-in account, as cloud onboarding reads it. */
export const accountOrganizationSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string(),
  role: organizationRoleSchema,
  /** The caller may create a cloud machine of this organization now: member, allowlisted, allowed by its policy. */
  mayCreateManagedHost: z.boolean(),
  /** The organization's host rules (§3.1). */
  hostRules: hostRulesSchema,
  /** As `DirectoryWorkspace.sessionCloudSync`: `false` when the organization's policy keeps its sessions on their hosts. */
  sessionCloudSync: z.boolean().optional(),
  /** Sign-up named it for the person; the app header offers to rename it (docs/plans/one-page-onboarding.md decision 2). Absent from an older control plane. */
  namePending: z.boolean().optional().catch(undefined),
})
export type AccountOrganization = z.infer<typeof accountOrganizationSchema>

/** `GET /v1/account`: what cloud onboarding needs to know about the signed-in account. */
export const accountResponseSchema = z.object({
  userId: z.string().min(1),
  /** When the account finished or skipped cloud onboarding (epoch ms); null before. */
  onboardingCompletedAt: z.number().nullable(),
  activeOrganizationId: z.string().min(1).nullable(),
  organizations: z.array(accountOrganizationSchema),
  /** What a new cloud host may be, for onboarding's "Size" picker; absent from an older control plane. */
  managedHostCatalog: managedHostCatalogSchema.optional().catch(undefined),
  /** The account's GitHub connection, made on its Connections page; null when not connected, absent from an older control plane. */
  github: z.object({ login: z.string().nullable() }).nullable().optional().catch(undefined),
})
export type AccountResponse = z.infer<typeof accountResponseSchema>

/**
 * The web client's tokens on the account origin (docs/plans/web-session-tokens.md). The
 * page holds no refresh token: the account origin signs its access tokens from the
 * website session on every call. It takes only the session cookie, and only from a page
 * of the account origin (an exact `Origin`). The answer carries tokens only: the first
 * screen's data comes in the page HTML.
 */
export const WEB_TOKENS_PATH = '/api/web/tokens'
/** The most hosts one request may name. */
export const MAX_WEB_TOKEN_HOSTS = 64

/** `POST /api/web/tokens`: the hosts the page wants tokens for. The token for our servers comes with every answer. */
export const webTokensRequestSchema = z.object({
  hostIds: z.array(z.string().min(1)).max(MAX_WEB_TOKEN_HOSTS),
})
export type WebTokensRequest = z.infer<typeof webTokensRequestSchema>

/** One access token and its end (epoch ms). */
const webTokenSchema = z.object({ token: z.string().min(1), expiresAt: z.number() })

/** A host's token, or the reason the account plane gave none (`solus_refusal`, else the OAuth error code). */
export const webHostTokenSchema = z.union([
  webTokenSchema.extend({ hostId: z.string().min(1) }),
  z.object({ hostId: z.string().min(1), refused: z.string().min(1) }),
])

export const webTokensResponseSchema = z.object({
  /** The token for both our servers (`aud: [account, api]`). */
  serversToken: webTokenSchema,
  hosts: z.array(webHostTokenSchema),
})
export type WebTokensResponse = z.infer<typeof webTokensResponseSchema>

/** The account that linked a personal or self-hosted host, as the control plane knows it. */
export const hostOwnerIdentitySchema = z.object({
  userId: z.string().min(1),
  email: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
})
export type HostOwnerIdentity = z.infer<typeof hostOwnerIdentitySchema>

/** One organization a host may deliver records to, and whether the machine itself is shared with it. */
export const hostOrganizationSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string(),
  /** Members of the organization may reach this machine through grants. */
  shared: z.boolean(),
  hostRules: hostRulesSchema,
  /**
   * The organization's policy document (plans/030 §5.2). The host decodes it with
   * `validatePolicyDocument`, so a document from a newer schema reads as unenforceable
   * instead of failing the whole standing.
   */
  policy: z.unknown(),
  /** The host policy this organization assigned to this host, or null. */
  hostPolicy: z.object({ policyId: z.string().min(1), document: z.unknown() }).nullable(),
  /**
   * Every current member's user id, sent only for an organization the machine is
   * shared with. A person who is not in it was removed: the host removes their seats
   * and ends their sockets (plan 004 item 10). Absent from an older control plane,
   * and then the host removes nothing.
   */
  memberUserIds: z.array(z.string().min(1)).optional(),
})
export type HostOrganization = z.infer<typeof hostOrganizationSchema>

/**
 * `GET /v1/hosts/:hostId/organizations` with the host's control token: what the control plane
 * knows about this host's standing (§3, §3.1, §6.1) — its kind, the account that
 * linked it, and the organizations it may deliver to with each one's policy. A host
 * reads it at link time and again every few minutes, so a policy change reaches it
 * without a restart.
 */
export const hostOrganizationsResponseSchema = z.object({
  hostId: z.string().min(1),
  kind: machineKindSchema,
  /** Null on a cloud machine: nobody's machine. */
  owner: hostOwnerIdentitySchema.nullable(),
  organizations: z.array(hostOrganizationSchema),
  /**
   * The webhooks of this host that an organization admin paused (docs/plans/webhooks.md §2.7).
   * The receiver refuses them after verification, and Replay refuses them.
   * Absent from an older control plane: nothing is paused.
   */
  pausedWebhookIds: z.array(z.string().min(1)).optional(),
  /** The organization whose host policy holds the `host` section on this host (plans/030 §3); null when none. */
  hostOwnerOrganizationId: z.string().min(1).nullable(),
  /**
   * `false`: this control plane keeps no session copies (its deployment config
   * `SESSION_CLOUD_SYNC`), so the host sends no transcript rows, turn diffs,
   * Insights texts, or session repository (docs/session-cloud-copy.md). Absent
   * from an older control plane, and then it does.
   */
  sessionCloudSync: z.boolean().optional(),
})
export type HostOrganizationsResponse = z.infer<typeof hostOrganizationsResponseSchema>

/**
 * `PUT /v1/hosts/:hostId/activity` with the host's control token, from a managed host only (plan
 * 004 item 3). The machine holds itself awake while it is busy; the control plane
 * uses the report to wake a paused machine before `nextWakeAt` and to put off a
 * restart for a new release or spec while `busy`. Sent when either value changes, and
 * again at least every hour: a report older than that says nothing.
 */
export const hostActivityReportSchema = z.object({
  /** A turn runs, or a permission, question or plan waits for a person. */
  busy: z.boolean(),
  /** When the next scheduled automation is due (epoch ms); null when none is. */
  nextWakeAt: z.number().int().nonnegative().nullable(),
})
export type HostActivityReport = z.infer<typeof hostActivityReportSchema>
/** How long a host activity report stands; the host renews it before then. */
export const HOST_ACTIVITY_REPORT_TTL_MS = 90 * 60_000

// ── Live Activity relay ──────────────────────────────────────────────────────

/**
 * The iOS Live Activity card (docs/plans/live-activity-push.md). The phone builds it
 * from every host it knows and updates it while the app runs. A suspended app cannot,
 * so each host reports its own rows to the control plane, which merges them into the
 * card and sends the card to APNs. The card shows titles and statuses only, never a
 * prompt or a reply: it is on the Lock Screen.
 */
export const agentActivityPhaseSchema = z.enum([
  'starting',
  'running',
  'waiting_for_approval',
  'waiting_for_input',
  /** A provider limit parks the turn; it resumes by itself. */
  'limited',
  'completed',
  'failed',
  'stale',
])
export type AgentActivityPhase = z.infer<typeof agentActivityPhaseSchema>

const LIVE_AGENT_ACTIVITY_PHASES: ReadonlySet<AgentActivityPhase> = new Set(['starting', 'running', 'waiting_for_approval', 'waiting_for_input', 'limited'])

/** A phase in which the agent work is not finished: the card stays while one row has it. */
export function isLiveAgentActivityPhase(phase: AgentActivityPhase): boolean {
  return LIVE_AGENT_ACTIVITY_PHASES.has(phase)
}

export function agentActivitySubtitle(activeCount: number): string {
  return activeCount > 0 ? 'Agent work in progress' : 'Agent work completed'
}

/** ActivityKit drops a payload over 4 KB; the card shows at most five rows. */
export const AGENT_ACTIVITY_MAX_ROWS = 5

/** The Live Activity's name in the app (`createLiveActivity`); an APNs content state must carry it. */
export const AGENT_ACTIVITY_NAME = 'AgentActivity'

/** The card's stale date, on the phone and in a push: past it the card says "Out of date". */
export const AGENT_ACTIVITY_STALE_AFTER_MS = 10 * 60_000

/** Keep the same card between turns; remove it after five minutes without live work. */
export const AGENT_ACTIVITY_IDLE_AFTER_MS = 5 * 60_000

export const agentActivityRowSchema = z.object({
  /** The host as the phone knows it; the phone's id, not the control plane's. */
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

/** The APNs gateway the phone's push token belongs to: a development build's token is a sandbox token. */
export const apnsEnvironmentSchema = z.enum(['production', 'sandbox'])
export type ApnsEnvironment = z.infer<typeof apnsEnvironmentSchema>

/**
 * `PUT /v1/hosts/:hostId/live-activities` with the host's control token. `card` is the
 * card the phone showed when it gave this host the token, at `generation` (the phone's
 * clock, so a later card has a higher one); `rows` are this host's rows of that card as
 * they are now. The control plane keeps the newest generation, replaces the rows each
 * host reports, and sends the card when it changed: an update while a row is live, and
 * the end of the card when none is.
 */
/** A Live Activity's APNs push token, hex. */
export const liveActivityPushTokenSchema = z.string().regex(/^[0-9a-f]{16,400}$/)

export const liveActivityReportSchema = z.object({
  pushToken: liveActivityPushTokenSchema,
  environment: apnsEnvironmentSchema,
  generation: z.number().int().nonnegative(),
  card: agentActivityCardSchema,
  rows: z.array(agentActivityRowSchema).max(AGENT_ACTIVITY_MAX_ROWS),
})
export type LiveActivityReport = z.infer<typeof liveActivityReportSchema>

// ── Organizations and guests ─────────────────────────────────────────────────

/**
 * `POST /v1/hosts/:hostId/organizations`: the owner shares a personal or self-hosted
 * host with one more organization they belong to; `DELETE
 * /v1/hosts/:hostId/organizations/:organizationId` takes it back. A host may be shared
 * with several organizations at once, each independently (R15).
 */
export const hostShareRequestSchema = z.object({
  organizationId: z.string().min(1),
})
export type HostShareRequest = z.infer<typeof hostShareRequestSchema>

/** One person in an organization's directory, as the share dialog lists them. */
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

/** `GET /v1/orgs/:organizationId/directory`, cached by the client for the session. */
export const organizationDirectorySchema = z.object({
  organizationId: z.string().min(1),
  name: z.string(),
  members: z.array(directoryMemberSchema),
  teams: z.array(directoryTeamSchema),
})
export type OrganizationDirectory = z.infer<typeof organizationDirectorySchema>

/**
 * Every host route takes the host's own access token as `Authorization: Bearer`:
 * a client credentials token for `CONTROL_AUDIENCE`, issued to this host's client
 * for the current registration. A token of an earlier registration, or of another
 * host, is refused with `invalid_host_credential`.
 */

/**
 * `GET /v1/hosts/:id/link` with the host's control token: the check at boot. The
 * generation is the registration's; `tunnel` is null while the host is not linked.
 */
export const hostLinkResponseSchema = z.object({
  hostId: z.string().min(1),
  generation: z.number().int().nonnegative(),
  desired: uplinkDesiredStateSchema,
  tunnel: hostTunnelSchema.nullable(),
  /**
   * The webhook forwarder secret of the current link (see `linkHostResponseSchema`), only
   * while linked.
   */
  forwarderSecret: z.string().min(1).optional(),
  /**
   * Whether the forwarder holds webhooks while this host is offline (docs/plans/webhooks.md §2.3);
   * true when the host was never linked. Optional only for an older control plane, which has no forwarder.
   */
  holdWebhooks: z.boolean().optional(),
})
export type HostLinkResponse = z.infer<typeof hostLinkResponseSchema>

/**
 * `POST /v1/hosts/:id/link` with the host's control token: turn the link on (ADR 0001
 * §2.2 rule 9). A host with an address is reached there; any other host gets a tunnel
 * and its connector token. Nothing else changes. `DELETE` on the same path turns the
 * link off, removes the tunnel, and forgets the address of a personal host.
 */
export const linkHostRequestSchema = z.object({
  proxiedPort: z.number().int().min(1).max(65535),
  /** Sets or changes the address of a personal host; absent keeps what the host has. */
  address: z.string().min(1).optional(),
})
export type LinkHostRequest = z.infer<typeof linkHostRequestSchema>

export const linkHostResponseSchema = z.object({
  tunnel: hostTunnelSchema,
  /**
   * `cloudflared` credential; tunnel only, never an API credential. Absent when the
   * host is reached at its own address: that address forwards to the proxied listener,
   * so there is no tunnel to run.
   */
  connectorToken: z.string().min(1).optional(),
  /**
   * The webhook forwarder secret (docs/plans/webhooks.md §2.5): `hfs_` and 52 base32
   * characters. The HMAC key is the UTF-8 bytes of the whole string. The forwarder signs
   * `hostId.webhookId.deliveryId.receivedAt` with it (HMAC-SHA256, lowercase hex, header
   * `x-solus-hook-proof`). A new link makes a new secret. The host keeps it in its secret
   * store next to the connector token. Absent from a control plane without the
   * forwarder: the host then shows no cloud URL.
   */
  forwarderSecret: z.string().min(1).optional(),
})
export type LinkHostResponse = z.infer<typeof linkHostResponseSchema>

// ── Webhook forwarder (docs/plans/webhooks.md §2.3, §2.4) ───────────────────

/** `PUT /v1/hosts/:id/link/hooks` with the host's control token: the hold switch. The answer is the same shape. */
export const hostWebhookHoldSchema = z.object({
  holdWebhooks: z.boolean(),
})
export type HostWebhookHold = z.infer<typeof hostWebhookHoldSchema>

/**
 * `POST /v1/hosts/:id/hooks/drain` with the host's control token, body `{}`: deliver the
 * held requests of this host now, oldest first. The host asks when its tunnel registers a
 * connection and at server start. `503 {"error":"hook_inbox_unavailable"}` with
 * `retry-after` means ask again.
 */
export const hookDrainRequestSchema = z.object({})
export type HookDrainRequest = z.infer<typeof hookDrainRequestSchema>

/** The requests the inbox lost for each webhook ID since the last drain (dropped at a limit, or deleted at 24 hours). */
export const lostWebhookRequestsSchema = z.record(z.string().min(1), z.number().int().nonnegative())
export type LostWebhookRequests = z.infer<typeof lostWebhookRequestsSchema>

/** The drain answer. The inbox resets the counts when it answers; a host that is not linked gets `{ lost: {} }`. */
export const hookDrainResponseSchema = z.object({
  lost: lostWebhookRequestsSchema,
})
export type HookDrainResponse = z.infer<typeof hookDrainResponseSchema>

// ── A machine that enrolls at boot ──────────────────────────────────────────

/**
 * A machine that no person sets up gets its link code in its environment
 * (plans/034-one-cloud-machine-kind.md §3): the control plane made it through a compute
 * provider, or a script starts it. The server reads the code once, removes it from the
 * environment before any child process starts, and enrolls with it before it opens a
 * listener, as `solus setup --link CODE` does for a person. `SOLUS_MACHINE_ADDRESS` is
 * the machine's own HTTPS address, when the control plane does not know it already.
 */
export const LINK_CODE_ENV = 'SOLUS_LINK_CODE'
export const MACHINE_ADDRESS_ENV = 'SOLUS_MACHINE_ADDRESS'

// ── Host delegations ─────────────────────────────────────────────────────────

/**
 * A host's delegation for a person is a row on the account plane (ADR 0001 §2.2 rule 6):
 * this host may act for this person in this scope, bound to the client grant it was
 * made from. The token exchange makes or replaces it and answers one access token for
 * the Solus API, with no refresh token. Deleting the host or registering it again
 * removes its rows; a sign-out ends them at the next request.
 */
export const delegationScopeSchema = z.union([z.literal('personal'), z.object({ organizationId: z.string().min(1) })])
export type DelegationScope = z.infer<typeof delegationScopeSchema>

/** A token the delegation-token route or the exchange gives lives one hour. */
export const DELEGATION_TOKEN_TTL_SECONDS = 60 * 60

/**
 * `POST /v1/hosts/:hostId/delegation-token`, with the host's own control token as
 * `Authorization: Bearer`: one access token for a delegation the host holds, for one
 * resource — the Solus API, the account plane, or another host the person reaches
 * within the delegation's scope (`hostAudience`). Each request is the live check.
 */
export const hostDelegationTokenRequestSchema = z.object({
  userId: z.string().min(1),
  scope: delegationScopeSchema,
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

/**
 * Why the account plane gives a host no token for a person. 401 with
 * `invalid_host_credential`: the control token is not of this host's current
 * registration (`host_not_registered`). 403 with `invalid_grant` for the rest. A
 * refusal of another host (`host_not_reachable`, `host_outside_organization`,
 * `host_not_ready`) refuses that host only; the delegation stands. `no_delegation`: the
 * account plane holds no row; the person's client presents again to make one.
 */
export const delegationRefusalSchema = z.enum([
  'host_not_registered',
  'no_delegation',
  'grant_revoked',
  'not_the_owner',
  'not_a_member',
  'host_not_in_organization',
  'personal_hosts_not_allowed',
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
  /** The host's control token is not of this host's current registration: another copy registered, or the owner deleted the host. */
  'invalid_host_credential',
  'cross_origin',
  'host_not_found',
  'not_a_member',
  'organization_not_found',
  'rate_limited',
  'tunnel_provisioning_failed',
  'tunnel_not_configured',
  /** `PUT /v1/hosts/:id/link/hooks` for a host that is not linked (docs/plans/webhooks.md §2.3). */
  'host_not_linked',
  /** `POST /v1/hosts/:id/hooks/drain`: the inbox did not answer. The host asks again after `retry-after`. */
  'hook_inbox_unavailable',
  'tunnel_account_limit',
  'managed_hosts_not_configured',
  'managed_provisioning_failed',
  /** The address a host gave is not an `https:` origin with no path, query, or credentials. */
  'machine_address_invalid',
  'refused_by_host_policy',
  'workspace_not_configured',
  'host_not_in_organization',
  /** The organization does not allow personal hosts (§3.1): no link, grant, or run for it on this machine. */
  'personal_hosts_not_allowed',
  /** An organization ticket was redeemed with a user grant that is not this host's, has expired, or names nobody. */
  'invalid_user_grant',
  /** A settings write named a revision that is no longer current; the body carries the current document. */
  'settings_conflict',
  /** Synced settings were cleared since this client last read them; it must turn sync on again. */
  'settings_generation_changed',
  /** Only an organization owner may change its settings. */
  'not_settings_manager',
  /** The control plane has no APNs credentials: a Live Activity changes only while the app runs. */
  'push_not_configured',
  /** APNs did not accept a Live Activity update; the host must retry it. */
  'push_delivery_failed',
  /** A host that acts for a person asked to change, stop, restart, or delete itself (plans/035-cloud-machine-tools.md §4). */
  'acting_host_is_target',
  /** A host that acts for a person in one organization asked for another organization's host or record (plans/035 §4). */
  'outside_delegation',
])
export type UplinkErrorCode = z.infer<typeof uplinkErrorCodeSchema>

/** Every `/v1` error body. */
export const uplinkErrorBodySchema = z.object({
  error: uplinkErrorCodeSchema.or(z.string()),
  message: z.string().optional(),
})

// ── Host RPC (local-owner only) ──────────────────────────────────────────────

/**
 * The owner's client hands the host a ticket and tells it where the directory is
 * (`uplinkRegister`). A host that is registered already ignores a personal ticket and
 * refuses an organization ticket.
 */
export interface HostRegistrationRequest {
  ticket: string
  /** The account origin that issued the ticket, e.g. `https://app.solus.sh`. */
  directoryUrl: string
  /** The machine's own HTTPS address (`enrollHostRequestSchema`); absent, the host gets a tunnel. */
  address?: string
  /** `false` registers without turning the link on: the desktop's own host stays off the
   *  internet until its owner turns Link on (docs/plans/one-page-onboarding.md decision 4). */
  link?: boolean
}

/** Whether the host is registered to an account (rule 8), and whose. */
export const hostRegistrationStatusSchema = z.discriminatedUnion('registered', [
  z.object({ registered: z.literal(false) }),
  z.object({
    registered: z.literal(true),
    registration: hostRegistrationSchema,
    /** The account the host is registered to; null until the control plane answered, and on a cloud machine. */
    owner: hostOwnerIdentitySchema.nullable(),
  }),
])
export type HostRegistrationStatus = z.infer<typeof hostRegistrationStatusSchema>

/** Whether the internet reaches the host, at its own address or through its tunnel (rule 9). */
export const hostLinkStatusSchema = z.discriminatedUnion('linked', [
  /** `error`: the stored link Solus cloud no longer accepts, and why. Linking again replaces it. */
  z.object({ linked: z.literal(false), error: z.string().optional() }),
  z.object({
    linked: z.literal(true),
    tunnel: hostTunnelSchema,
    /** `direct`: the host is reached at its own address, with no tunnel. Absent is a tunnel. */
    reach: z.enum(['tunnel', 'direct']).optional(),
    state: uplinkLinkStateSchema,
  }),
])
export type HostLinkStatus = z.infer<typeof hostLinkStatusSchema>

/** What a host says about itself and the cloud: its registration, and apart from it, its link. */
export const uplinkStatusSchema = z.object({
  registration: hostRegistrationStatusSchema,
  link: hostLinkStatusSchema,
})
export type UplinkStatus = z.infer<typeof uplinkStatusSchema>

// ── Client shell (desktop main / cloud-served web) ───────────────────────────

/** What a client needs to link a host: the ticket and where it came from. */
export interface UplinkEnrollmentTicket extends EnrollmentTicketResponse {
  directoryUrl: string
}

/** The account's host directory, with the origin it belongs to. */
export interface UplinkDirectory {
  directoryUrl: string
  hosts: DirectoryHost[]
  workspaces: DirectoryWorkspace[]
  /** As `DirectoryResponse.sessionCloudSync`. */
  sessionCloudSync?: boolean
}
