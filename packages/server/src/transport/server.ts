import type { RpcMethod } from '@solus/contracts/rpc'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { SolusApiRequest } from '@solus/contracts/solus-api/request'
import { createLogger, isDebugEnabled } from '../logger'
import { assertRpcAccess, type ResourceAccess } from '../admission/access-policy'
import type { Principal } from '../admission/principal'
import { actorFor, HOST_ACTOR, type Actor } from '../admission/actor'
import { withActorScope } from '../execution/seats/acting-identity'
import { ALL_ROLES, assertPlaneServed, type SolusRole } from '../host/roles'

const log = createLogger('server', 'server.ts')

export const LOCAL_DEVICE_LABEL = 'This Mac'

export const INTERNAL_HANDLER_CTX: HandlerCtx = { clientId: 'internal', principal: HOST_ACTOR.principal, actor: HOST_ACTOR }

export function logClientRequest(method: RpcMethod, args: RpcInvocationArgs, clientId: string): void {
  if (!isDebugEnabled() || method === 'activityLease') return
  if (method === 'solusApiRequest') {
    const request = args[0] as Partial<SolusApiRequest> | undefined
    log.debug('rpc_method_invoked', { method, clientId, apiMethod: request?.method, apiRoute: request?.path?.split('?')[0] })
  } else if (['terminal', 'vaultKeySave', 'atlassianConnectApiToken', 'browserBookmarkSources', 'browserPasswords', 'browserLibrary', 'browserInteract', 'browserReportSurface', 'browserOpen', 'browserNavigate', 'browserAnswerBasicAuth', 'browserAttachCapture', 'hostsPair', 'hostsAddOverSsh', 'hostsUnlockForwarded', 'transcribeAudio', 'voiceStreamFeed', 'integrationUpdate', 'integrationConnectSubmit', 'mcpAppCallTool', 'appCall', 'appSecretSet', 'vaultItemSave', 'vaultItemReveal', 'vaultOnePasswordConnect', 'vaultImport', 'writeReviewState', 'authRenew', 'accountPresent'].includes(method)) {
    log.debug('rpc_method_invoked', { method, clientId })
  } else {
    log.debug('rpc_method_invoked', { method, clientId, args })
  }
}

export class SolusServer {
  private updateTrial = false

  get isVerifyingUpdate(): boolean { return this.updateTrial }

  setUpdateTrial(active: boolean): void { this.updateTrial = active }

  private handlers = new Map<RpcMethod, Handler>()
  private resources: ResourceAccess | undefined
  private decidedInQuery: ReadonlySet<RpcMethod> = new Set()
  private roles: ReadonlySet<SolusRole> = ALL_ROLES

  useResourceAccess(resources: ResourceAccess, decidedInQuery: ReadonlySet<RpcMethod> = new Set()): void {
    this.resources = resources
    this.decidedInQuery = decidedInQuery
  }

  useRoles(roles: ReadonlySet<SolusRole>): void {
    this.roles = roles
  }

  servesExecution(): boolean {
    return this.roles.has('execution')
  }

  register<M extends RpcMethod>(method: M, handler: RpcHandler<M>): void {
    if (this.handlers.has(method)) {
      throw new Error(`SolusServer: duplicate handler for "${method}"`)
    }
    this.handlers.set(method, handler as Handler)
  }

  handle<M extends RpcMethod>(method: M, args: RpcArgs<M>, ctx: CallerCtx): Promise<RpcResult<M>>
  async handle(method: RpcMethod, args: RpcInvocationArgs, caller: CallerCtx): Promise<RpcInvocationResult> {
    if (!caller?.principal) throw new Error(`SolusServer: "${method}" was called without a principal`)
    const ctx: HandlerCtx = { ...caller, actor: actorFor(caller.principal) }
    if (ctx.principal.kind !== 'system') assertPlaneServed(method, this.roles)
    if (!this.decidedInQuery.has(method)) await assertRpcAccess(method, ctx.principal, args, this.resources)
    if (this.updateTrial && method !== 'hostUpdateStatus') throw new Error('Solus is verifying an update. Try again after it restarts.')
    const handler = this.handlers.get(method)
    if (!handler) throw new Error(`SolusServer: no handler for "${method}"`)
    const run = () => withActorScope(ctx.actor, () => handler(args, ctx))
    if (!isDebugEnabled()) return await run()
    const startedAt = performance.now()
    const pending = run()
    const blockedMs = Math.round(performance.now() - startedAt)
    if (blockedMs >= 20) log.warn('rpc_handler_blocked_loop', { method, clientId: ctx.clientId, blockedMs })
    return await pending
  }

  hasHandler(method: string): method is RpcMethod {
    return this.handlers.has(method as RpcMethod)
  }

}

type RpcApiMethod<M extends RpcMethod> = M extends keyof SolusAPI ? SolusAPI[M] : never
export type RpcArgs<M extends RpcMethod> = RpcApiMethod<M> extends (...args: infer Args) => Promise<infer _Result>
  ? Args
  : never
export type RpcResult<M extends RpcMethod> = RpcApiMethod<M> extends (...args: infer _Args) => Promise<infer Result>
  ? Result
  : never
type RpcArgsByMethod = { [M in RpcMethod]: RpcArgs<M> }
type RpcResultByMethod = { [M in RpcMethod]: RpcResult<M> }
export type RpcInvocationArgs = RpcArgsByMethod[RpcMethod]
export type RpcInvocationResult = RpcResultByMethod[RpcMethod]
export type Handler = (
  args: RpcInvocationArgs,
  ctx: HandlerCtx,
) => RpcInvocationResult | Promise<RpcInvocationResult>
export type RpcHandler<M extends RpcMethod> = (
  args: RpcArgs<M>,
  ctx: HandlerCtx,
) => RpcResult<M> | Promise<RpcResult<M>>

export interface HandlerCtx {
  clientId: string
  principal: Principal
  actor: Actor
  abortSignal?: AbortSignal
  deviceLabel?: string
  actingHostId?: string
  deviceId?: string
  isDirectConnection?: boolean
  renewAccess?: (accessToken: string) => Promise<number>
}

export type CallerCtx = Omit<HandlerCtx, 'actor'>
