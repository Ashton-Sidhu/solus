import { providerInstanceSignInSchema, providerInstanceTargetSchema, providerInstanceCodeSchema } from '@solus/contracts/provider-instances'
import { ProviderInstanceAuth } from '../../execution/seats/provider-instance-auth'
import { mcpStartup } from '../../integrations/mcp-startup'
import { seatKey } from '../../execution/seats/seat-manager'
import { mcpStartupIssueSchema, agentAuthFlowRequestSchema, agentAuthMcpTargetSchema, agentAuthSubmitRequestSchema, agentAuthTargetSchema } from '@solus/contracts/agent-auth'
import { agentProfileCopySchema } from '@solus/contracts/agent-profile'
import { SEAT_PROVIDERS, seatConnectCodeRequestSchema, seatConnectStartRequestSchema, seatConnectTokenRequestSchema, seatProviderRequestSchema, seatRemoveRequestSchema } from '@solus/contracts/seats'
import { parseUserKey } from '@solus/contracts/user'
import type { AgentAuthFlows } from '../../execution/seats/agent-auth'
import type { AgentProfileManager, AgentProfileTarget } from '../../execution/seats/agent-profile'
import { actingAgentProfileDocument, patchActingAgentProfileDocument } from '../../execution/seats/agent-profile-document'
import type { SeatConnector } from '../../execution/seats/seat-connect'
import { isHostOwner, type Principal } from '../../admission/principal'
import type { SeatStore } from '../../execution/seats/seat-manager'
import { seatFor } from '../../admission/actor'
import type { SolusServer } from '../server'

export function registerSeatHandlers(server: SolusServer, deps: { seats: SeatStore; connector: SeatConnector; profiles: AgentProfileManager; agentAuth: AgentAuthFlows; providerInstancesChanged: () => void }): void {
  const instances = new ProviderInstanceAuth({ seats: deps.seats, connector: deps.connector, changed: deps.providerInstancesChanged })
  server.register('providerInstanceStatus', ([request], ctx) => instances.status(seatFor(ctx.actor), providerInstanceTargetSchema.parse(request).instanceId))
  server.register('providerInstanceSignIn', ([request], ctx) => {
    const { instanceId, browserOnHost } = providerInstanceSignInSchema.parse(request)
    return instances.start(seatFor(ctx.actor), instanceId, browserOnHost)
  })
  server.register('providerInstanceSubmitCode', async ([request], ctx) => {
    const { instanceId, code } = providerInstanceCodeSchema.parse(request)
    await instances.submit(seatFor(ctx.actor), instanceId, code)
    return { submitted: true as const }
  })
  server.register('providerInstanceCancelSignIn', async ([request], ctx) => ({ cancelled: await instances.cancel(seatFor(ctx.actor), providerInstanceTargetSchema.parse(request).instanceId) }))
  server.register('providerInstanceSignOut', ([request], ctx) => instances.disconnect(seatFor(ctx.actor), providerInstanceTargetSchema.parse(request).instanceId))
  server.register('seatList', (_args, ctx) => deps.seats.list(seatFor(ctx.actor)))

  server.register('seatConnectStart', (args, ctx) => {
    const { provider, antigravity, browserOnHost } = seatConnectStartRequestSchema.parse(args[0])
    return deps.connector.start(seatFor(ctx.actor), provider, undefined, { antigravity, browserOnHost, email: ctx.actor.user?.email })
  })

  server.register('seatConnectSubmitCode', async (args, ctx) => {
    const { provider, code } = seatConnectCodeRequestSchema.parse(args[0])
    await deps.connector.submitCode(seatFor(ctx.actor), provider, code)
    return { submitted: true as const }
  })

  server.register('seatConnectCancel', async (args, ctx) => {
    const { provider } = seatProviderRequestSchema.parse(args[0])
    return { cancelled: await deps.connector.cancel(seatFor(ctx.actor), provider) }
  })

  server.register('seatConnectToken', async (args, ctx) => {
    const { provider, token, antigravity } = seatConnectTokenRequestSchema.parse(args[0])
    const seat = seatFor(ctx.actor)
    await deps.connector.cancel(seat, provider)
    return deps.seats.storeToken(seat, provider, token, antigravity)
  })

  server.register('seatDisconnect', async (args, ctx) => {
    const { provider } = seatProviderRequestSchema.parse(args[0])
    const seat = seatFor(ctx.actor)
    await deps.connector.cancel(seat, provider)
    return deps.seats.disconnect(seat, provider)
  })

  server.register('seatRemove', async (args) => {
    const request = seatRemoveRequestSchema.parse(args[0])
    const userId = parseUserKey(request.userId)
    const provider = request.provider
    for (const each of provider ? [provider] : SEAT_PROVIDERS) await deps.connector.cancel({ kind: 'user', userId }, each)
    return { removed: await deps.seats.remove(userId, provider) }
  })

  server.register('mcpStartupList', (_args, ctx) => mcpStartup.list(seatKey(seatFor(ctx.actor))))
  server.register('mcpStartupToggle', ([input], ctx) => {
    const issue = mcpStartupIssueSchema.parse(input)
    mcpStartup.change(seatKey(seatFor(ctx.actor)), issue, issue.status !== 'disabled')
  })
  server.register('agentAuthStart', (args, ctx) => deps.agentAuth.start(seatFor(ctx.actor), agentAuthTargetSchema.parse(args[0])))

  server.register('agentAuthSubmit', async (args, ctx) => {
    const { flowId, value } = agentAuthSubmitRequestSchema.parse(args[0])
    await deps.agentAuth.submit(seatFor(ctx.actor), flowId, value)
    return { submitted: true as const }
  })

  server.register('agentAuthCancel', (args, ctx) => {
    const { flowId } = agentAuthFlowRequestSchema.parse(args[0])
    return { cancelled: deps.agentAuth.cancel(seatFor(ctx.actor), flowId) }
  })

  server.register('agentAuthSignOut', (args, ctx) => deps.agentAuth.signOut(seatFor(ctx.actor), agentAuthMcpTargetSchema.parse(args[0])))

  server.register('agentProfileRead', () => deps.profiles.read())

  server.register('agentProfileApply', (args, ctx) => deps.profiles.apply(profileTargetOf(ctx.principal), agentProfileCopySchema.parse(args[0]), { kind: 'computer' }))

  server.register('agentProfilePull', (_args, ctx) => deps.profiles.pull(profileTargetOf(ctx.principal)))

  server.register('agentProfileStatus', (_args, ctx) => deps.profiles.status(profileTargetOf(ctx.principal)))
  server.register('agentProfileDocumentGet', () => actingAgentProfileDocument())
  server.register('agentProfileDocumentPatch', ([change]) => patchActingAgentProfileDocument(change))
}

export function profileTargetFor(principal: Principal): AgentProfileTarget | null {
  if (principal.kind === 'org-member') return { kind: 'member', userId: principal.userId, organizationId: principal.organizationId, name: principal.displayName }
  return isHostOwner(principal) ? { kind: 'owner' } : null
}

export function profileTargetOf(principal: Principal): AgentProfileTarget {
  const target = profileTargetFor(principal)
  if (!target) throw new Error('Only the owner or an organization member has an agent profile on this host.')
  return target
}
