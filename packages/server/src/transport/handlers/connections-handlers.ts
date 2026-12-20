import { enforce, hostPolicies, hostPolicyStore } from '../../host/policy/host-policy-store'
import { accountConnectionsUrl } from '../../connection-credentials/account-reads'
import { ownerKeyOf } from '../../admission/actor'
import { credentialLocationOf } from '../../connection-credentials/connection-credentials'
import { permissionsFor } from '../../admission/access-policy'
import { wirePrincipalKind } from '../../admission/principal'
import { generatePairToken, listPairedDevices, revokeDevice, getHostId } from '../../admission/auth'
import { appAccessChecks, appApproverOf, approvedRedirect, createAppPairingCode, type AppApprover } from '../../admission/app-sign-in'
import { readAppSignInRequest, settleAppSignInRequest } from '../../admission/app-sign-in-requests'
import { createTokenBucketRateLimiter } from '../rate-limit'
import { advertisedRoutes, listReachableEndpoints } from '../endpoints'
import { appAddressesOf, probeAppAddress } from '../app-addresses'
import type { HostAddresses } from '../host-addresses'
import { hostIdentity } from '../../host/host-identity'
import { shareRoutesFor } from '../../sharing/share-routes'
import { shareResourceSchema, type ShareResource } from '@solus/contracts/sharing'
import { createLogger } from '../../logger'
import { captureServerEvent } from '../../analytics'
import { hostIdentityKeySchema } from '@solus/contracts/host-identity'
import type { DiscoveredServer } from '@solus/contracts/types'
import type { ConnectionsServerInfo, RemoteAccessMode, TailscaleServeStatus } from '@solus/contracts/host-api'
import type { HandlerCtx, SolusServer } from '../server'
import { hostUserKey } from '../../host/host-user'
import { memberUsers } from '../../host/member-users'
import { recentEventLoopStall } from '../../host/event-loop-stalls'
import { isCloudMachine } from '../../host/cloud-machine'
import { sshTarget } from '../../host/ssh-target'
import { githubCredentials } from '../../providers/github/credentials'
import type { IntroducedHosts } from '../../execution/orchestration/introduced-hosts'
import { z } from 'zod'

const log = createLogger('main', 'connections-handlers')

export interface ConnectionsDeps {
  getServerInfo(): Pick<ConnectionsServerInfo, 'host' | 'port' | 'allowLan' | 'remoteAccess' | 'requireAuth' | 'trustLocalNetwork' | 'hostKind' | 'roles' | 'alwaysOn'>
  getActiveSessions(): ActiveConnectionSession[]
  discoverServers(): Promise<DiscoveredServer[]>
  setRemoteAccess(remoteAccess: RemoteAccessMode): Promise<{ remoteAccess: RemoteAccessMode; host: string; port: number; allowLan: boolean; requireAuth: boolean }>
  getTailscaleServe(): Promise<TailscaleServeStatus>
  enableTailscaleServe(port: number): Promise<TailscaleServeStatus>
  disableTailscaleServe(): Promise<TailscaleServeStatus>
  setTailscaleFunnel(enabled: boolean): Promise<TailscaleServeStatus>
  hostAddresses: Pick<HostAddresses, 'list'>
  setTrustLocalNetwork(trustLocalNetwork: boolean): { trustLocalNetwork: boolean }
  introducedHosts: Pick<IntroducedHosts, 'list' | 'issue' | 'accept' | 'forget' | 'allow'>
  disconnectRemoteHost(hostId: string): void
  onIntroduced?(): void
  tunnelUrl(): string | null
  mirrorOrigin(resource: ShareResource): Promise<string | null>
}

export interface ActiveConnectionSession {
  id: string
  deviceLabel: string
  deviceId: string | null
  isActingHost: boolean
  connectedAt: number
}

export interface AggregatedConnectionSession extends Omit<ActiveConnectionSession, 'isActingHost'> {
  connectionCount: number
  connectionIds: string[]
}

export function aggregateConnectionSessionsByDevice(sessions: ActiveConnectionSession[]): AggregatedConnectionSession[] {
  const grouped = new Map<string, AggregatedConnectionSession>()

  for (const session of sessions) {
    const key = session.deviceId ? `device:${session.deviceId}` : `connection:${session.id}`
    const existing = grouped.get(key)
    if (!existing) {
      grouped.set(key, {
        id: session.deviceId ? key : session.id,
        deviceLabel: session.deviceLabel,
        deviceId: session.deviceId,
        connectedAt: session.connectedAt,
        connectionCount: 1,
        connectionIds: [session.id],
      })
      continue
    }

    existing.connectionCount += 1
    existing.connectionIds.push(session.id)
    existing.connectedAt = Math.min(existing.connectedAt, session.connectedAt)
  }

  return [...grouped.values()].sort((a, b) => a.connectedAt - b.connectedAt)
}

// `gh auth token` can wait on a keychain prompt; never let it hold up a connection.
function callerHasGithub(): Promise<boolean> {
  return Promise.race([
    githubCredentials().hasCredential('github.com').catch(() => false),
    new Promise<boolean>((resolve) => setTimeout(resolve, 2_000, false)),
  ])
}

export function registerConnectionsHandlers(server: SolusServer, deps: ConnectionsDeps): void {
  void isCloudMachine()
  server.register('connectionsGetServerInfo', async (_args, ctx) => {
    const info = deps.getServerInfo()
    const principal = ctx.principal
    const githubConnected = callerHasGithub()
    const routes = await advertisedRoutes(info.host, info.port)
    const answer: ConnectionsServerInfo = {
      ...info,
      hostId: getHostId(),
      routes,
      cloudWithoutTailnet: await isCloudMachine() && !routes.some((route) => route.kind === 'tailnet'),
      tailscaleServe: await deps.getTailscaleServe(),
      sshTarget: await sshTarget(),
      identityKey: hostIdentity().publicKey(),
      principal: wirePrincipalKind(principal),
      permissions: permissionsFor(principal),
      policy: loadedPolicy(),
    }
    const connectionsUrl = credentialLocationOf(ownerKeyOf(ctx.actor)).kind === 'account' ? accountConnectionsUrl() : null
    if (connectionsUrl) answer.accountConnectionsUrl = connectionsUrl
    if (ctx.actor.user) answer.user = ctx.actor.user
    if (principal.kind === 'owner') {
      answer.userId = hostUserKey()
    }
    if (principal.kind === 'org-member') {
      answer.userId = principal.userId
      answer.organizationId = principal.organizationId
      answer.displayName = principal.displayName
      const users = memberUsers()
      if (users && !users.userOf(principal.userId)) answer.memberWorkspace = 'preparing'
    }
    if (principal.kind === 'guest') {
      answer.displayName = principal.displayName
      answer.userId = principal.accountUserId
      answer.share = { resource: principal.share.resource, role: principal.share.role }
      if (principal.share.actions) answer.share.actions = principal.share.actions
    }
    const stall = recentEventLoopStall()
    if (stall) answer.recentEventLoopStall = stall
    answer.githubConnected = await githubConnected
    return answer
  })

  server.register('connectionsListEndpoints', async () => {
    const { host, port } = deps.getServerInfo()
    return await listReachableEndpoints(host, port)
  })

  server.register('shareLinkOrigin', async (args) => {
    const resource = shareResourceSchema.parse(args[0])
    const mirror = await deps.mirrorOrigin(resource)
    if (mirror) return { origin: mirror }
    const { host, port } = deps.getServerInfo()
    return { origin: shareRoutesFor(deps.tunnelUrl(), await listReachableEndpoints(host, port))[0]?.url ?? null }
  })
  server.register('discoverServers', () => deps.discoverServers())

  server.register('connectionsGeneratePairToken', () => {
    enforce(hostPolicies().capabilityDenial('remoteAccess', 'pairing devices'))
    const t = generatePairToken()
    log.info('pair_token_generated', { expiresInMinutes: 5 })
    captureServerEvent('pair_token_generated', {})
    return t
  })

  server.register('connectionsListSessions', () => {
    return aggregateConnectionSessionsByDevice(deps.getActiveSessions())
  })

  server.register('connectionsListDevices', () => listPairedDevices())

  const appAddresses = async () => appAddressesOf(await deps.hostAddresses.list())

  server.register('connectionsAppEndpoint', async () => {
    const addresses = await appAddresses()
    return {
      localUrl: `http://localhost:${deps.getServerInfo().port}/mcp`,
      publicUrl: addresses.find((address) => address.reach === 'internet')?.url ?? null,
      addresses,
    }
  })

  server.register('connectionsTestAppAddress', async (args) => {
    const { source } = testAddressSchema.parse(args[0])
    const address = (await appAddresses()).find((candidate) => candidate.source === source)
    if (!address) return { reachable: false, reason: 'This host has no address from that source now.' }
    const result = await probeAppAddress(address, { hostId: getHostId() })
    log.info('app_address_tested', { source, reachable: result.reachable })
    return result
  })

  server.register('connectionsCreateAppPairingCode', (args, ctx) => {
    const [{ access }] = args
    const approver = appApproverOf(ctx.principal)
    if (!approver) throw new Error('Only the host owner or a member of its organization can connect an outside app.')
    const code = createAppPairingCode(approver, access)
    log.info('app_pairing_code_created', { expiresAt: code.expiresAt, approver: approver.kind, access })
    return code
  })

  server.register('connectionsReadAppSignIn', (args, ctx) => {
    const approver = signInApprover(ctx)
    const by = readSignInSchema.parse(args[0])
    if ('checkCode' in by && !checkCodeReads.allow(approver.kind === 'member' ? `member:${approver.userId}` : 'owner')) throw new Error('Too many tries. Wait a minute.')
    const found = readAppSignInRequest(by)
    if (!found) throw new Error(NO_SIGN_IN)
    return found.view
  })

  server.register('connectionsDecideAppSignIn', (args, ctx) => {
    const approver = signInApprover(ctx)
    const { requestId, decision } = decideSignInSchema.parse(args[0])
    const found = readAppSignInRequest({ requestId })
    if (!found) throw new Error(NO_SIGN_IN)
    const { signIn } = found
    if (decision === 'approve') {
      const denied = appAccessChecks().appDenial(signIn.app, approver)
      if (denied) throw new Error(denied)
    }
    settleAppSignInRequest(requestId, decision === 'approve' ? { approve: approvedRedirect(signIn, approver) } : 'deny')
    const facts = { decision, app: signIn.app, access: signIn.access, approver: approver.kind }
    if (approver.kind === 'member') log.info('app_sign_in_decided', { ...facts, userId: approver.userId, organizationId: approver.organizationId })
    else log.info('app_sign_in_decided', facts)
    return { ok: true as const }
  })

  server.register('connectionsRevokeDevice', (args) => {
    const [{ deviceId }] = args
    const isActingHost = deps.getActiveSessions().some((session) => session.deviceId === deviceId && session.isActingHost)
    revokeDevice(deviceId, isActingHost ? 'host' : 'grant')
    return { ok: true }
  })

  server.register('connectionsSetRemoteAccess', async (args) => {
    const [{ remoteAccess }] = args
    return deps.setRemoteAccess(remoteAccess === 'off' || remoteAccess === 'private' ? remoteAccess : 'any')
  })

  server.register('connectionsGetTailscaleServe', () => deps.getTailscaleServe())
  server.register('connectionsEnableTailscaleServe', (args) => deps.enableTailscaleServe(args[0].port))
  server.register('connectionsDisableTailscaleServe', () => deps.disableTailscaleServe())
  server.register('connectionsSetTailscaleFunnel', (args) => deps.setTailscaleFunnel(z.object({ enabled: z.boolean() }).parse(args[0]).enabled))

  server.register('connectionsSetTrustLocalNetwork', (args) => {
    const [{ trustLocalNetwork }] = args
    return deps.setTrustLocalNetwork(trustLocalNetwork === true)
  })

  server.register('hostIntroductionsList', () => deps.introducedHosts.list())

  server.register('hostIntroductionIssue', (args) => {
    enforce(hostPolicies().capabilityDenial('remoteAccess', 'host introductions'))
    const [forHost] = args
    return deps.introducedHosts.issue(forHostSchema.parse(forHost))
  })

  server.register('hostIntroductionAccept', async (args) => {
    enforce(hostPolicies().capabilityDenial('remoteAccess', 'host introductions'))
    const [{ introduction, grantedDeviceId }] = args
    const parsed = introductionSchema.parse(introduction)
    await deps.introducedHosts.accept(parsed, z.string().min(1).parse(grantedDeviceId))
    deps.disconnectRemoteHost(parsed.hostId)
    deps.onIntroduced?.()
    return { ok: true as const }
  })

  server.register('hostIntroductionForget', (args) => {
    const [{ hostId }] = args
    const forgotten = deps.introducedHosts.forget(hostId)
    deps.disconnectRemoteHost(hostId)
    return { forgotten }
  })

  server.register('hostIntroductionAllow', (args) => {
    const [{ hostId }] = args
    return { allowed: deps.introducedHosts.allow(hostId) }
  })
}

const testAddressSchema = z.object({ source: z.enum(['solus', 'tailscale-funnel', 'tailscale-serve', 'custom']) }).strict()
const readSignInSchema = z.union([z.object({ requestId: z.string().min(1).max(128) }).strict(), z.object({ checkCode: z.string().min(1).max(16) }).strict()])
const decideSignInSchema = z.object({ requestId: z.string().min(1).max(128), decision: z.enum(['approve', 'deny']) }).strict()
const NO_SIGN_IN = 'This sign-in does not wait for approval. Start it again in the app.'
const checkCodeReads = createTokenBucketRateLimiter(10, 60_000)

function signInApprover(ctx: HandlerCtx): AppApprover {
  const approver = ctx.actingHostId ? null : appApproverOf(ctx.principal)
  if (!approver) throw new Error('Only the host owner or a member of its organization can approve an outside app, from their own Solus client.')
  return approver
}

const forHostSchema = z.object({ hostId: z.string().min(1), label: z.string().max(128) })
const introductionSchema = z.object({
  hostId: z.string().min(1),
  label: z.string().max(128),
  urls: z.array(z.string().min(1)).max(16),
  sessionToken: z.string().min(1),
  deviceId: z.string().min(1),
  identityKey: hostIdentityKeySchema,
})

function loadedPolicy(): NonNullable<ConnectionsServerInfo['policy']> {
  const mdm = hostPolicyStore().mdm()
  const cloud: NonNullable<ConnectionsServerInfo['policy']>['cloud'] = []
  for (const [organizationId, entry] of Object.entries(hostPolicies().set.organizations)) {
    if (entry.state !== 'ready') continue
    cloud.push({ organizationId, kind: 'organization', revision: entry.policy.document.revision ?? null })
    if (entry.hostPolicy) cloud.push({ organizationId, kind: 'host', revision: entry.hostPolicy.document.revision ?? null })
  }
  return { mdmSource: mdm?.source ?? null, mdmFingerprint: mdm?.fingerprint ?? null, cloud }
}
