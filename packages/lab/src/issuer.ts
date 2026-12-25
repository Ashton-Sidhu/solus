import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { z } from 'zod'
import {
  ACCESS_TOKEN_TTL_SECONDS,
  ACCESS_TOKEN_TYPE,
  ACCOUNT_AUDIENCE,
  CLIENT_ASSERTION_TYPE,
  CONTROL_AUDIENCE,
  accessTokenClaimsSchema,
  hostClientId,
  DEFAULT_HOST_RULES,
  ORGANIZATION_TICKET_PREFIX,
  enrollHostRequestSchema,
  formatLinkCode,
  linkHostRequestSchema,
  hostAudience,
  type HostOrganizationsResponse,
  type DelegationRefusalCode,
  type HostDelegationsResponse,
  type HostDelegationTokenResponse,
  hostDelegationTokenRequestSchema,
  TOKEN_EXCHANGE_GRANT_TYPE,
  tokenAudiences,
  SOLUS_API_AUDIENCE,
  type AccessTokenClaims,
  type PersonAccessTokenClaims,
  type EnrollHostResponse,
  type HostKind,
  type HostPublicJwk,
  type HostLinkResponse,
  type HostRegistration,
  type LinkHostResponse,
} from '@solus/contracts/uplink'
import type { CloudApiErrorCode } from '@solus/contracts/cloud-api/errors'
import { PROBLEM_CONTENT_TYPE, problemOf } from '@solus/contracts/problem'
import { organizationPolicyTemplate, type PolicyDocument } from '@solus/contracts/policy'
import { PERSONAS, type Persona } from './personas'

export type SignedInPersona = Exclude<Persona, { kind: 'guest' }>

const addressSchema = z.object({ port: z.number().int().positive() })


function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url')
}

interface IssuedLink {
  link: HostLinkResponse
  publicJwk: HostPublicJwk
  organizationId?: string
  address?: string
}

export interface BootLinkCodeInput {
  hostId: string
  organizationId: string
  address?: string
  hasManagedCompute?: boolean
}

interface BootTicket extends BootLinkCodeInput {
  enrolled: { publicJwk: HostPublicJwk; answer: EnrollHostResponse } | null
}

const LAB_CONNECTOR_TOKEN = 'lab-connector-token'

function isMachineAddress(address: string): boolean {
  try {
    const url = new URL(address)
    return url.protocol === 'https:' && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password
  } catch {
    return false
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  let body = ''
  for await (const chunk of request) body += chunk
  return body
}

interface HostControlClaims {
  iss: string
  aud: string
  sub: string
  client_id: string
  jti: string
  iat: number
  exp: number
  host_id: string
  host_generation: number
}

type OrganizationMember = Extract<Persona, { kind: 'org-member' }>

interface Delegation {
  hostId: string
  userId: string
  grantId: string
  clientId: string | null
}

interface TokenAnswer {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  issued_token_type?: string
}

type IssuerReply =
  | { keys: Array<JsonWebKey & { kid: string }> }
  | HostLinkResponse
  | HostOrganizationsResponse
  | HostDelegationsResponse
  | TokenAnswer
  | EnrollHostResponse
  | LinkHostResponse
  | HostDelegationTokenResponse
  | { access_token: string; token_type: 'Bearer'; expires_in: number }
  | { error: string; message?: string; error_description?: string; solus_refusal?: string }

const tokenRequestSchema = z.discriminatedUnion('grant_type', [
  z.object({
    grant_type: z.literal(TOKEN_EXCHANGE_GRANT_TYPE),
    subject_token: z.string().min(1),
    subject_token_type: z.literal(ACCESS_TOKEN_TYPE),
  }),
  z.object({ grant_type: z.literal('client_credentials'), resource: z.literal(CONTROL_AUDIENCE) }),
])
const delegationKey = (hostId: string, userId: string): string => `${hostId}\u0000${userId}`
const clientAssertionSchema = z.object({ client_assertion_type: z.literal(CLIENT_ASSERTION_TYPE), client_assertion: z.string().min(1) })
const assertionClaimsSchema = z.object({ iss: z.string().min(1), sub: z.string().min(1), exp: z.number() })
const controlClaimsSchema = z.object({ aud: z.literal(CONTROL_AUDIENCE), host_id: z.string().min(1), host_generation: z.number(), exp: z.number() })

function sendJson(response: ServerResponse, status: number, body: IssuerReply): void {
  response.statusCode = status
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify(body))
}

function sendProblem(response: ServerResponse, status: number, code: CloudApiErrorCode, detail = `The Lab answered ${code}.`): void {
  response.statusCode = status
  response.setHeader('content-type', PROBLEM_CONTENT_TYPE)
  response.end(JSON.stringify(problemOf({ status, code, detail })))
}

export interface MintOptions {
  hostId: string
  hostKind: HostKind
  hostOwnerUserId?: string
  ttlSeconds?: number
}

export class LabIssuer {
  readonly kid = 'lab-k1'
  private readonly privateKey: KeyObject
  private readonly jwk: JsonWebKey & { kid: string }
  private server: Server | null = null
  private port = 0
  private minted = 0
  private readonly links = new Map<string, IssuedLink>()
  private readonly bootTickets = new Map<string, BootTicket>()
  private readonly delegations = new Map<string, Delegation>()
  private organizationPolicy: PolicyDocument = organizationPolicyTemplate('Lab')
  private workspaceUrl: string | null = null
  private readonly origin: string | null

  constructor(options: { privateKeyJwk?: JsonWebKey; port?: number; origin?: string } = {}) {
    this.origin = options.origin ?? null
    if (options.privateKeyJwk) {
      this.privateKey = createPrivateKey({ key: options.privateKeyJwk, format: 'jwk' })
      const publicKey = createPublicKey(this.privateKey)
      this.jwk = { ...publicKey.export({ format: 'jwk' }), kid: this.kid, alg: 'ES256', use: 'sig' }
    } else {
      const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
      this.privateKey = privateKey
      this.jwk = { ...publicKey.export({ format: 'jwk' }), kid: this.kid, alg: 'ES256', use: 'sig' }
    }
    this.port = options.port ?? 0
  }

  exportPrivateKeyJwk(): JsonWebKey {
    return this.privateKey.export({ format: 'jwk' })
  }

  get issuer(): string {
    return this.origin ?? `http://127.0.0.1:${this.port}`
  }

  get jwksUrl(): string {
    return `${this.issuer}/jwks`
  }

  async start(): Promise<void> {
    if (this.server) return
    this.server = createServer((request, response) => {
      void this.handle(request, response).catch((error) => {
        sendJson(response, 500, { error: 'lab_issuer_failed', message: error instanceof Error ? error.message : String(error) })
      })
    })
    await new Promise<void>((resolve) => this.server!.listen(this.port, '127.0.0.1', resolve))
    const address = addressSchema.safeParse(this.server.address())
    this.port = address.success ? address.data.port : 0
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  issueBootLinkCode(input: BootLinkCodeInput): string {
    const ticket = `${ORGANIZATION_TICKET_PREFIX}lab_${randomBytes(18).toString('base64url')}`
    this.bootTickets.set(ticket, { ...input, enrolled: null })
    return formatLinkCode(ticket, this.issuer)
  }

  issueEnrolledLink(hostId: string, proxiedPort: number, publicJwk: HostPublicJwk, organizationId?: string): EnrollHostResponse {
    const tunnel = { hostname: `h-${hostId}.lab.invalid`, proxiedPort }
    const address = organizationId ? `https://${tunnel.hostname}` : undefined
    const registration = this.issueRegistration(hostId, 1, { publicJwk, organizationId, address, link: organizationId ? { desired: 'linked', tunnel } : { desired: 'unlinked', tunnel: null } }, false)
    return { registration, oauthClient: { clientId: hostClientId(hostId) } }
  }

  private issueRegistration(hostId: string, generation: number, host: Omit<IssuedLink, 'link'> & { link: Pick<HostLinkResponse, 'desired' | 'tunnel'> }, hasManagedCompute: boolean): HostRegistration {
    const issued: HostRegistration = {
      hostId,
      issuer: this.issuer,
      jwksUrl: this.jwksUrl,
      directoryUrl: this.issuer,
      generation,
    }
    if (host.organizationId) {
      issued.organizationId = host.organizationId
      if (hasManagedCompute) issued.hasManagedCompute = true
    }
    if (this.workspaceUrl) issued.apiUrl = this.workspaceUrl
    for (const [key, delegation] of this.delegations) if (delegation.hostId === hostId) this.delegations.delete(key)
    this.links.set(hostId, { ...host, link: { hostId, generation, ...host.link } })
    return issued
  }

  issuedLink(hostId: string): HostLinkResponse | null {
    return this.links.get(hostId)?.link ?? null
  }

  setOrganizationPolicy(document: PolicyDocument | null): void {
    this.organizationPolicy = document ?? organizationPolicyTemplate('Lab')
  }

  setWorkspaceRoute(url: string | null): void {
    this.workspaceUrl = url
  }

  get workspaceRoute(): string | null {
    return this.workspaceUrl
  }

  issueWorkspaceGrant(persona: SignedInPersona, ttlSeconds?: number): string {
    return this.mint(persona, { hostId: SOLUS_API_AUDIENCE, hostKind: 'api', ttlSeconds })
  }

  issueDelegatedToken(hostId: string, persona: OrganizationMember, grantId = `${persona.id}-grant`): string {
    return this.signDelegated(hostId, persona, persona.organizationId, grantId)
  }

  private signDelegated(hostId: string, persona: SignedInPersona, organizationId: string | null, grantId: string): string {
    const nowSeconds = Math.floor(Date.now() / 1000)
    this.minted += 1
    const clientId = hostClientId(hostId)
    const base = {
      iss: this.issuer,
      aud: [SOLUS_API_AUDIENCE, ACCOUNT_AUDIENCE],
      sub: persona.userId,
      grant_id: grantId,
      jti: `lab-${this.minted}-${nowSeconds}`,
      iat: nowSeconds,
      exp: nowSeconds + ACCESS_TOKEN_TTL_SECONDS,
      client_id: clientId,
      act: { sub: clientId, host_id: hostId },
      hostKind: 'api' as const,
      displayName: persona.displayName,
    }
    if (!organizationId) return this.sign({ ...base, access: 'owner' })
    if (persona.kind !== 'org-member') throw new Error(`${persona.id} is in no organization`)
    return this.sign({ ...base, access: 'org-member', organizationId, organizationRole: persona.organizationRole, teamIds: [...persona.teamIds] })
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', this.issuer)
    if (url.pathname === '/jwks') {
      sendJson(response, 200, { keys: [this.jwk] })
      return
    }
    if (url.pathname === '/v1/hosts/enroll' && request.method === 'POST') {
      await this.handleEnroll(request, response)
      return
    }
    const organizationsMatch = /^\/v1\/hosts\/([^/]+)\/organizations$/.exec(url.pathname)
    if (organizationsMatch && request.method === 'GET') {
      const hostId = organizationsMatch[1]!
      if (!this.controlCaller(hostId, request.headers.authorization)) {
        sendProblem(response, 401, 'invalid_host_credential')
        return
      }
      sendJson(response, 200, this.standingOf(hostId))
      return
    }
    const disconnectMatch = /^\/v1\/hosts\/([^/]+)\/delegations\/([^/]+)$/.exec(url.pathname)
    if (disconnectMatch && request.method === 'DELETE') {
      const hostId = decodeURIComponent(disconnectMatch[1]!)
      if (!this.controlCaller(hostId, request.headers.authorization)) return sendProblem(response, 401, 'invalid_host_credential')
      const deleted = this.delegations.delete(delegationKey(hostId, decodeURIComponent(disconnectMatch[2]!)))
      if (!deleted) return sendProblem(response, 404, 'delegation_not_found')
      response.writeHead(204).end()
      return
    }
    const delegationMatch = /^\/v1\/hosts\/([^/]+)\/(delegations|delegation-token)$/.exec(url.pathname)
    if (delegationMatch) {
      await this.handleDelegation(delegationMatch[1]!, delegationMatch[2]!, request, response)
      return
    }
    if (url.pathname === '/api/auth/oauth2/token' && request.method === 'POST') {
      await this.handleToken(request, response)
      return
    }
    const linkMatch = /^\/v1\/hosts\/([^/]+)\/link$/.exec(url.pathname)
    if (linkMatch) {
      const issued = this.links.get(linkMatch[1]!)
      if (issued && this.controlCaller(linkMatch[1]!, request.headers.authorization)) {
        if (!issued.organizationId && request.method !== 'GET') return sendProblem(response, 404, 'host_not_found')
        if (request.method === 'PUT') {
          await this.handleLink(issued, request, response)
          return
        }
        if (request.method === 'DELETE') {
          issued.link = { ...issued.link, desired: 'unlinked', tunnel: null }
          response.statusCode = 204
          response.end()
          return
        }
        sendJson(response, 200, issued.link)
        return
      }
      if (issued) sendProblem(response, 401, 'invalid_host_credential')
      else sendProblem(response, 404, 'host_not_found')
      return
    }
    response.statusCode = 404
    response.end()
  }

  private standingOf(hostId: string): HostOrganizationsResponse {
    const cloudOrganizationId = this.links.get(hostId)?.organizationId
    return {
      hostId,
      kind: cloudOrganizationId ? 'cloud' : 'personal',
      owner: cloudOrganizationId ? null : { userId: PERSONAS.alice.userId, name: PERSONAS.alice.displayName },
      organizations: [{ organizationId: cloudOrganizationId ?? PERSONAS.alice.organizationId, name: 'Lab', shared: cloudOrganizationId !== undefined, hostRules: DEFAULT_HOST_RULES, policy: this.organizationPolicy, hostPolicy: null }],
      hostOwnerOrganizationId: null,
    }
  }

  private async handleEnroll(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parsed = enrollHostRequestSchema.safeParse(JSON.parse((await readBody(request)) || 'null'))
    if (!parsed.success) return sendProblem(response, 400, 'invalid_request')
    const { publicJwk } = parsed.data
    const ticket = this.bootTickets.get(parsed.data.ticket)
    if (!ticket || parsed.data.hostId !== ticket.hostId) return sendProblem(response, 401, 'invalid_ticket')
    if (ticket.enrolled) {
      const isSameKey = ticket.enrolled.publicJwk.x === publicJwk.x && ticket.enrolled.publicJwk.y === publicJwk.y
      return isSameKey ? sendJson(response, 200, ticket.enrolled.answer) : sendProblem(response, 401, 'invalid_ticket')
    }
    const address = parsed.data.address ?? ticket.address
    if (address !== undefined && !isMachineAddress(address)) return sendProblem(response, 400, 'machine_address_invalid')
    const generation = (this.links.get(ticket.hostId)?.link.generation ?? 0) + 1
    const registration = this.issueRegistration(ticket.hostId, generation, { publicJwk, organizationId: ticket.organizationId, address, link: { desired: 'unlinked', tunnel: null } }, ticket.hasManagedCompute === true)
    const answer: EnrollHostResponse = { registration, oauthClient: { clientId: hostClientId(ticket.hostId) } }
    ticket.enrolled = { publicJwk, answer }
    sendJson(response, 200, answer)
  }

  private async handleLink(issued: IssuedLink, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parsed = linkHostRequestSchema.safeParse(JSON.parse((await readBody(request)) || 'null'))
    if (!parsed.success) return sendProblem(response, 400, 'invalid_request')
    const { hostId } = issued.link
    const tunnel = { hostname: issued.address ? new URL(issued.address).host : `h-${hostId}.lab.invalid`, proxiedPort: parsed.data.proxiedPort }
    issued.link = { ...issued.link, desired: 'linked', tunnel }
    sendJson(response, 200, issued.address ? { tunnel } : { tunnel, connectorToken: LAB_CONNECTOR_TOKEN })
  }

  private async handleToken(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const refuse = (status: number, error: string, description: string) => sendJson(response, status, { error, error_description: description })
    let body = ''
    for await (const chunk of request) body += chunk
    const fields = Object.fromEntries(new URLSearchParams(body))
    const client = this.clientOf(fields)
    if (!client) return refuse(401, 'invalid_client', 'Unknown host client.')
    const parsed = tokenRequestSchema.safeParse(fields)
    if (!parsed.success) return refuse(400, 'invalid_request', 'Not a token exchange or client credentials.')
    const form = parsed.data
    if (form.grant_type === 'client_credentials') {
      const nowSeconds = Math.floor(Date.now() / 1000)
      this.minted += 1
      const clientId = hostClientId(client.hostId)
      const control: HostControlClaims = {
        iss: this.issuer, aud: CONTROL_AUDIENCE, sub: clientId, client_id: clientId, jti: `lab-${this.minted}-${nowSeconds}`,
        iat: nowSeconds, exp: nowSeconds + ACCESS_TOKEN_TTL_SECONDS, host_id: client.hostId, host_generation: client.generation,
      }
      return sendJson(response, 200, { access_token: this.sign(control), token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_SECONDS })
    }
    const subject = this.verified(form.subject_token)
    if (!subject || !tokenAudiences(subject).includes(hostAudience(client.hostId))) return refuse(400, 'invalid_grant', 'The subject token is not for this host.')
    if (subject.act || !subject.grant_id) return refuse(400, 'invalid_grant', 'The subject is not a person\'s token.')
    const cloudOrganization = this.links.get(client.hostId)?.organizationId ?? null
    if (!cloudOrganization && subject.access !== 'owner') return sendJson(response, 400, { error: 'invalid_grant', error_description: 'Only the owner of a personal host acts there.', solus_refusal: 'not_the_owner' })
    const delegation: Delegation = { hostId: client.hostId, userId: subject.sub, grantId: subject.grant_id, clientId: subject.client_id ?? null }
    const checked = this.liveCheck(delegation, cloudOrganization)
    if ('error' in checked) return sendJson(response, 400, checked)
    this.delegations.set(delegationKey(delegation.hostId, delegation.userId), delegation)
    sendJson(response, 200, { access_token: this.signDelegated(client.hostId, checked.persona, cloudOrganization, delegation.grantId), token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_SECONDS, issued_token_type: ACCESS_TOKEN_TYPE })
  }

  private async handleDelegation(hostId: string, route: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!this.controlCaller(hostId, request.headers.authorization)) return sendProblem(response, 401, 'invalid_host_credential')
    if (route === 'delegations' && request.method === 'GET') return sendJson(response, 200, this.delegationsOf(hostId))
    if (route !== 'delegation-token' || request.method !== 'POST') return sendProblem(response, 404, 'not_found')
    let body = ''
    for await (const chunk of request) body += chunk
    const parsed = hostDelegationTokenRequestSchema.safeParse(JSON.parse(body || 'null'))
    if (!parsed.success) return sendProblem(response, 400, 'invalid_request')
    const { userId, resource } = parsed.data
    const organizationId = parsed.data.organizationId ?? null
    const delegation = this.delegations.get(delegationKey(hostId, userId))
    if (!delegation) return sendProblem(response, 403, 'no_delegation')
    if (resource !== SOLUS_API_AUDIENCE && resource !== ACCOUNT_AUDIENCE) return sendProblem(response, 403, 'host_not_reachable')
    const checked = this.liveCheck(delegation, organizationId)
    if ('error' in checked) {
      if (checked.solus_refusal === 'no_delegation') this.delegations.delete(delegationKey(hostId, userId))
      return sendProblem(response, 403, checked.solus_refusal, checked.error_description)
    }
    sendJson(response, 200, { accessToken: this.signDelegated(hostId, checked.persona, organizationId, delegation.grantId), expiresIn: ACCESS_TOKEN_TTL_SECONDS })
  }

  private delegationsOf(hostId: string): HostDelegationsResponse {
    const cloudOrganization = this.links.get(hostId)?.organizationId ?? null
    const items = [...this.delegations.values()].flatMap((delegation) => {
      if (delegation.hostId !== hostId) return []
      const persona = this.personaOf(delegation.userId)
      if (!persona) return []
      const organizations = persona.kind === 'org-member' && (!cloudOrganization || cloudOrganization === persona.organizationId)
        ? [{ organizationId: persona.organizationId, name: 'Lab', role: persona.organizationRole }]
        : []
      if (cloudOrganization && organizations.length === 0) return []
      return [{ userId: delegation.userId, clientId: delegation.clientId, displayName: persona.displayName, email: null, organizations }]
    })
    return { items, nextCursor: null }
  }

  private personaOf(userId: string): SignedInPersona | null {
    const personas: readonly Persona[] = Object.values(PERSONAS)
    return personas.find((candidate): candidate is SignedInPersona => candidate.kind !== 'guest' && candidate.userId === userId) ?? null
  }

  private liveCheck(delegation: Delegation, organizationId: string | null): { persona: SignedInPersona } | { error: string; error_description: string; solus_refusal: DelegationRefusalCode } {
    const persona = this.personaOf(delegation.userId)
    if (!persona) return { error: 'invalid_grant', error_description: 'Unknown person.', solus_refusal: 'no_delegation' }
    const cloudOrganization = this.links.get(delegation.hostId)?.organizationId
    if (!cloudOrganization && persona.userId !== PERSONAS.alice.userId) return { error: 'invalid_grant', error_description: 'Only the owner of a personal host acts there.', solus_refusal: 'not_the_owner' }
    if (!organizationId) {
      if (cloudOrganization) return { error: 'invalid_grant', error_description: 'A cloud machine acts only in its organization.', solus_refusal: 'not_the_owner' }
      return { persona }
    }
    if (persona.kind !== 'org-member' || persona.organizationId !== organizationId) return { error: 'invalid_grant', error_description: 'The person is not a member of the organization.', solus_refusal: 'not_a_member' }
    if (cloudOrganization && cloudOrganization !== organizationId) return { error: 'invalid_grant', error_description: 'The host does not work for the organization.', solus_refusal: 'host_not_in_organization' }
    return { persona }
  }

  private clientOf(fields: Record<string, string>): { hostId: string; generation: number } | null {
    const parsed = clientAssertionSchema.safeParse(fields)
    if (!parsed.success) return null
    const [header, body, signature] = parsed.data.client_assertion.split('.')
    if (!header || !body || !signature) return null
    const claims = assertionClaimsSchema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    if (!claims.success || claims.data.iss !== claims.data.sub || claims.data.exp <= Date.now() / 1000) return null
    for (const [hostId, issued] of this.links) {
      if (hostClientId(hostId) !== claims.data.sub) continue
      const key = createPublicKey({ key: { ...issued.publicJwk }, format: 'jwk' })
      const valid = verify('sha256', Buffer.from(`${header}.${body}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))
      return valid ? { hostId, generation: issued.link.generation } : null
    }
    return null
  }

  private controlCaller(hostId: string, authorization: string | undefined): boolean {
    const token = authorization?.replace(/^Bearer\s+/i, '') ?? ''
    const [header, body, signature] = token.split('.')
    const issued = this.links.get(hostId)
    if (!header || !body || !signature || !issued) return false
    if (!verify('sha256', Buffer.from(`${header}.${body}`), { key: createPublicKey(this.privateKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))) return false
    const claims = controlClaimsSchema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    return claims.success && claims.data.host_id === hostId && claims.data.host_generation === issued.link.generation && claims.data.exp > Date.now() / 1000
  }

  private verified(token: string): AccessTokenClaims | null {
    const [header, body, signature] = token.split('.')
    if (!header || !body || !signature) return null
    const publicKey = createPublicKey(this.privateKey)
    if (!verify('sha256', Buffer.from(`${header}.${body}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))) return null
    const claims = accessTokenClaimsSchema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    return claims.success && claims.data.exp > Date.now() / 1000 ? claims.data : null
  }

  mint(persona: SignedInPersona, options: MintOptions): string {
    const nowSeconds = Math.floor(Date.now() / 1000)
    this.minted += 1
    const base = {
      iss: this.issuer,
      aud: options.hostId === SOLUS_API_AUDIENCE ? SOLUS_API_AUDIENCE : hostAudience(options.hostId),
      jti: `lab-${this.minted}-${nowSeconds}`,
      iat: nowSeconds,
      exp: nowSeconds + (options.ttlSeconds ?? ACCESS_TOKEN_TTL_SECONDS),
      hostKind: options.hostKind,
      displayName: persona.displayName,
      sub: persona.userId,
      grant_id: `${persona.id}-grant`,
      client_id: 'solus-desktop',
    }
    let claims: PersonAccessTokenClaims
    switch (persona.kind) {
      case 'host-owner':
        claims = { ...base, access: 'owner', hostOwnerUserId: persona.userId }
        break
      case 'org-member':
        claims = {
          ...base,
          access: 'org-member',
          organizations: [{ id: persona.organizationId, role: persona.organizationRole, teamIds: [...persona.teamIds] }],
        }
        if (options.hostOwnerUserId) claims.hostOwnerUserId = options.hostOwnerUserId
        break
    }
    return this.sign(claims)
  }

  private sign(claims: AccessTokenClaims | HostControlClaims): string {
    const header = base64Url(JSON.stringify({ alg: 'ES256', kid: this.kid, typ: 'JWT' }))
    const body = base64Url(JSON.stringify(claims))
    const signature = sign('sha256', Buffer.from(`${header}.${body}`), { key: this.privateKey, dsaEncoding: 'ieee-p1363' })
    return `${header}.${body}.${base64Url(signature)}`
  }
}
