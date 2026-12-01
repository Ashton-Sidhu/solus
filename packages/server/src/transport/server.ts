import type { RpcMethod } from '@solus/contracts/rpc'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { PlanPublishRequest } from '@solus/contracts/docs'
import type { SolusApiRequest } from '@solus/contracts/solus-api/request'
import { createLogger, isDebugEnabled } from '../logger'
import { assertRpcAccess, type ResourceAccess } from '../admission/access-policy'
import type { Principal } from '../admission/principal'
import { actorFor, HOST_ACTOR, type Actor } from '../admission/actor'
import { withActorScope } from '../execution/seats/acting-identity'
import { ALL_ROLES, assertPlaneServed, type SolusRole } from '../host/roles'

const log = createLogger('server', 'server.ts')

export const LOCAL_DEVICE_LABEL = 'This Mac'

/** The host calling itself: capability probes and other in-process dispatch. */
export const INTERNAL_HANDLER_CTX: HandlerCtx = { clientId: 'internal', principal: HOST_ACTOR.principal, actor: HOST_ACTOR }

/**
 * The single dispatch core. The WebSocket transport forwards requests through
 * The server is transport-agnostic: it doesn't know about IPC channels,
 * BrowserWindow, or sockets. Transports are thin shims that translate
 * their wire format into method+args.
 */
export class SolusServer {
  private updateTrial = false

  get isVerifyingUpdate(): boolean { return this.updateTrial }

  setUpdateTrial(active: boolean): void { this.updateTrial = active }

  private handlers = new Map<RpcMethod, Handler>()
  private resources: ResourceAccess | undefined
  private roles: ReadonlySet<SolusRole> = ALL_ROLES

  /** Ownership and share lists, once the host has opened its database. */
  useResourceAccess(resources: ResourceAccess): void {
    this.resources = resources
  }

  /** The planes this host serves (`SOLUS_ROLES`); a method outside them is refused. */
  useRoles(roles: ReadonlySet<SolusRole>): void {
    this.roles = roles
  }

  /** Whether this host has checkouts and agent processes to act on. A handler
   *  whose method reads on the collaboration plane but has one execution-only
   *  path refuses that path here, the same way the plane check would. */
  servesExecution(): boolean {
    return this.roles.has('execution')
  }

  register<M extends RpcMethod>(method: M, handler: RpcHandler<M>): void {
    if (this.handlers.has(method)) {
      throw new Error(`SolusServer: duplicate handler for "${method}"`)
    }
    // SAFETY: The method key and handler share M, so later dispatch supplies that method's exact tuple.
    this.handlers.set(method, handler as Handler)
  }

  handle<M extends RpcMethod>(method: M, args: RpcArgs<M>, ctx: CallerCtx): Promise<RpcResult<M>>
  async handle(method: RpcMethod, args: RpcInvocationArgs, caller: CallerCtx): Promise<RpcInvocationResult> {
    // Fail closed: a call that names no principal is refused before any handler runs.
    if (!caller?.principal) throw new Error(`SolusServer: "${method}" was called without a principal`)
    // The actor is resolved once here for every domain (plans/012 §4, U7); handlers never convert the principal.
    const ctx: HandlerCtx = { ...caller, actor: actorFor(caller.principal) }
    // The host calling itself crosses no plane; a client's call must land on one this host serves.
    if (ctx.principal.kind !== 'system') assertPlaneServed(method, this.roles)
    await assertRpcAccess(method, ctx.principal, args, this.resources)
    if (this.updateTrial && method !== 'hostUpdateStatus') throw new Error('Solus is verifying an update. Try again after it restarts.')
    if (isDebugEnabled() && method !== 'activityLease') {
      if (method === 'solusApiRequest') {
        // The body may carry a work's content and the query a value from a link: only the route is logged.
        // SAFETY: Runtime dispatch pairs this method with solusApiRequest's tuple; the handler validates it.
        const request = args[0] as Partial<SolusApiRequest> | undefined
        log.debug('rpc_method_invoked', { method, clientId: ctx.clientId, apiMethod: request?.method, apiRoute: request?.path?.split('?')[0] })
      } else if (['vaultKeySave', 'typeSafeKeySet', 'atlassianConnectApiToken', 'browserAnswerBasicAuth', 'browserAttachCapture', 'hostsPair', 'hostsAddOverSsh', 'hostsUnlockForwarded', 'transcribeAudio', 'voiceStreamFeed', 'integrationUpdate', 'integrationConnectSubmit', 'mcpAppCallTool', 'appCall', 'appSecretSet', 'writeReviewState', 'authRenew', 'accountPresent'].includes(method)) {
        // These carry a secret (an API key, an OAuth client secret, an access token, an SSH password) or a large payload, such as a work's content; only the call is logged.
        log.debug('rpc_method_invoked', { method, clientId: ctx.clientId })
      } else if (method === 'publishWork') {
        log.debug('rpc_method_invoked', { method, clientId: ctx.clientId, workId: args[0] })
      } else if (method === 'publishPlan') {
        // SAFETY: Runtime dispatch pairs this method with publishPlan's tuple.
        const request = args[0] as PlanPublishRequest
        log.debug('rpc_method_invoked', {
          method,
          clientId: ctx.clientId,
          sessionId: request.sessionId,
          planToolUseId: request.planToolUseId,
          contentLength: request.content.length,
        })
      } else {
        log.debug('rpc_method_invoked', { method, clientId: ctx.clientId, args })
      }
    }
    const handler = this.handlers.get(method)
    if (!handler) throw new Error(`SolusServer: no handler for "${method}"`)
    // Who the handler acts as (plans/019-acting-identity.md): the calling
    // person's seat and connections, or the host's own for its owner and itself.
    const run = () => withActorScope(ctx.actor, () => handler(args, ctx))
    if (!isDebugEnabled()) return await run()
    // The part of a handler that runs before its first await is the part that
    // blocks every other request. Debug builds report it when it is long
    // enough to matter, so a slow boot names the handler that held the loop.
    const startedAt = performance.now()
    const pending = run()
    const blockedMs = Math.round(performance.now() - startedAt)
    if (blockedMs >= 20) log.warn('rpc_handler_blocked_loop', { method, clientId: ctx.clientId, blockedMs })
    return await pending
  }

  hasHandler(method: string): method is RpcMethod {
    // SAFETY: The map contains every accepted RPC method and rejects all other strings.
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
  /** Identifies the client that issued the call (e.g. "ws:abcd"). */
  clientId: string
  /** Who is calling. Built at admission; required — see `docs/plans/personal-uplink.md` P1. */
  principal: Principal
  /** The user the call is for, resolved from the principal by `SolusServer.handle()` (plans/012 §4). */
  actor: Actor
  /** In-process callers can cancel work; transports do not accept this from wire input. */
  abortSignal?: AbortSignal
  /** Web-client device label, set after pairing. */
  deviceLabel?: string
  /** The host that presented a person's token for them (`act`): an agent working for the person, not the person at a client. */
  actingHostId?: string
  /**
   * Stable device identifier from the paired client session token. Used to scope
   * tabs per-device so one device's tabs don't appear on another device's snapshot.
   */
  deviceId?: string
  /**
   * Continues a token-admitted socket with the client's next access token and answers its
   * new expiry (ms); rejects when the token does not continue it. Absent on a transport
   * whose connection has no expiry (Electron IPC, a paired or local socket).
   */
  renewAccess?: (accessToken: string) => Promise<number>
}

/** What a transport hands `SolusServer.handle()`: the call's context before the actor is resolved. */
export type CallerCtx = Omit<HandlerCtx, 'actor'>
