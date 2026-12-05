import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { formatCheckCode, normalizeCheckCode } from '@solus/contracts/add-machine'
import type { AppAccess } from '@solus/contracts/host-api'
import { isLoopbackHost, outsideAppOf, type OutsideAppId } from '@solus/contracts/outside-apps'
import { hostKindSchema, organizationRoleSchema } from '@solus/contracts/uplink'
import { isHostOwner, type Principal } from './principal'
import { getAssetSigningSecret, readSignedToken, signToken } from './signed-token'


const clientIdSchema = z.object({
  mcpClient: z.literal(1),
  name: z.string().min(1).max(64),
  redirectUris: z.array(z.url()).min(1).max(8),
}).strict()
export type RegisteredClient = z.infer<typeof clientIdSchema>

export function registerClient(name: string, redirectUris: string[]): string {
  const client: RegisteredClient = { mcpClient: 1, name: name.trim().slice(0, 64) || 'MCP app', redirectUris }
  return signToken(client, getAssetSigningSecret())
}

export function registeredClient(clientId: string): RegisteredClient | null {
  return readSignedToken(clientId, getAssetSigningSecret(), clientIdSchema)
}

export const appApproverSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('owner') }).strict(),
  z.object({
    kind: z.literal('member'),
    userId: z.string().min(1),
    organizationId: z.string().min(1),
    organizationRole: organizationRoleSchema,
    teamIds: z.array(z.string()),
    hostKind: hostKindSchema,
    displayName: z.string(),
  }).strict(),
])
export type AppApprover = z.infer<typeof appApproverSchema>

export function appApproverOf(principal: Principal): AppApprover | null {
  if (isHostOwner(principal)) return { kind: 'owner' }
  if (principal.kind !== 'org-member') return null
  return { kind: 'member', userId: principal.userId, organizationId: principal.organizationId, organizationRole: principal.organizationRole, teamIds: principal.teamIds, hostKind: principal.hostKind, displayName: principal.displayName }
}

export const APP_PAIRING_CODE_TTL_MS = 10 * 60 * 1000
interface AppPairingCode { expiresAt: number; approver: AppApprover; access: AppAccess }
const pairingCodes = new Map<string, AppPairingCode>()

export function createAppPairingCode(approver: AppApprover, access: AppAccess, now = Date.now()) {
  for (const [code, entry] of pairingCodes) if (entry.expiresAt <= now) pairingCodes.delete(code)
  const code = formatCheckCode((n) => randomInt(n))
  const expiresAt = now + APP_PAIRING_CODE_TTL_MS
  pairingCodes.set(code, { expiresAt, approver, access })
  return { code, access, expiresAt }
}

export function spendAppPairingCode(typed: string, now = Date.now()): Omit<AppPairingCode, 'expiresAt'> | null {
  const code = normalizeCheckCode(typed)
  if (!code) return null
  const entry = pairingCodes.get(code)
  pairingCodes.delete(code)
  return entry && entry.expiresAt > now ? { approver: entry.approver, access: entry.access } : null
}

export function appOfClient(client: RegisteredClient): OutsideAppId {
  return outsideAppOf(client.redirectUris)
}

export function redirectPlace(redirectUri: string) {
  const url = new URL(redirectUri)
  const web = url.protocol === 'http:' || url.protocol === 'https:'
  return { label: web ? url.host : `${url.protocol}${url.host ? `//${url.host}` : ''}`, onThisComputer: web && isLoopbackHost(url.hostname) }
}

export interface AuthorizationRequest {
  clientId: string
  appName: string
  app: OutsideAppId
  redirectUri: string
  codeChallenge: string
  state: string | null
  access: AppAccess
}

const CODE_TTL_MS = 60 * 1000
export interface ApprovedSignIn extends AuthorizationRequest {
  approver: AppApprover
}
const codes = new Map<string, ApprovedSignIn & { expiresAt: number }>()

export function approvedRedirect(request: AuthorizationRequest, approver: AppApprover, now = Date.now()): string {
  for (const [code, entry] of codes) if (entry.expiresAt <= now) codes.delete(code)
  const code = randomBytes(32).toString('base64url')
  codes.set(code, { ...request, approver, expiresAt: now + CODE_TTL_MS })
  const url = new URL(request.redirectUri)
  url.searchParams.set('code', code)
  if (request.state !== null) url.searchParams.set('state', request.state)
  return url.toString()
}

export function deniedRedirect(request: Pick<AuthorizationRequest, 'redirectUri' | 'state'>): string {
  const url = new URL(request.redirectUri)
  url.searchParams.set('error', 'access_denied')
  if (request.state !== null) url.searchParams.set('state', request.state)
  return url.toString()
}

export function withdrawRedirect(redirect: string): void {
  const code = new URL(redirect).searchParams.get('code')
  if (code) codes.delete(code)
}

export function redeemCode(code: string, clientId: string, redirectUri: string, codeVerifier: string, now = Date.now()): ApprovedSignIn | null {
  const entry = codes.get(code)
  codes.delete(code)
  if (!entry || entry.expiresAt <= now || entry.clientId !== clientId || entry.redirectUri !== redirectUri) return null
  const challenge = createHash('sha256').update(codeVerifier).digest('base64url')
  const expected = Buffer.from(entry.codeChallenge)
  const received = Buffer.from(challenge)
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null
  return entry
}

export function resetAppSignInForTests(): void {
  pairingCodes.clear()
  codes.clear()
}

export interface AppAccessChecks {
  appDenial(app: OutsideAppId, approver: AppApprover): string | null
  memberHasAccess(approver: Extract<AppApprover, { kind: 'member' }>): Promise<boolean>
}

let checks: AppAccessChecks = { appDenial: () => null, memberHasAccess: async () => false }

export function installAppAccessChecks(next: AppAccessChecks): void {
  checks = next
}

export function appAccessChecks(): AppAccessChecks {
  return checks
}
