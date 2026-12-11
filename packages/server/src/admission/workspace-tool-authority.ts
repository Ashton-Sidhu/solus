import { AsyncLocalStorage } from 'node:async_hooks'
import type { Permission, ResourceActionPath } from '@solus/contracts/permissions'
import type { ResourceRole, ShareResource } from '@solus/contracts/sharing'
import type { Principal } from './principal'
import { actorFor, type Actor } from './actor'
import type { AccessResource } from './access'
import { assertRpcAccess, authorize, type ResourceAccess } from './access-policy'

const authority = new AsyncLocalStorage<Principal>()
export function withWorkspaceToolAuthority<T>(principal: Principal, run: () => T): T { return authority.run(principal, run) }
export function workspaceToolAuthority(): Principal | undefined { return authority.getStore() }

export function requireToolPrincipal(): Principal {
  const principal = workspaceToolAuthority()
  if (!principal) throw new Error('This tool needs the person that its turn works for.')
  return principal
}

export function toolCallActor(): Actor | undefined {
  const principal = workspaceToolAuthority()
  return principal && principal.kind !== 'system' ? actorFor(principal) : undefined
}

let roleOfResource: ((principal: Principal, resource: ShareResource) => Promise<ResourceRole>) | null = null
let resourceAccess: ResourceAccess | null = null

export function installToolAccess(roleFor: (principal: Principal, resource: ShareResource) => Promise<ResourceRole>, resources: ResourceAccess): void {
  roleOfResource = roleFor
  resourceAccess = resources
}

const COMMAND_ARGS = {
  createHeadlessSession: (): unknown[] => [],
  promptHeadlessSession: (sessionId: string): unknown[] => [{ sessionId }],
  stopSession: (sessionId: string): unknown[] => [sessionId],
  sessionQueue: (sessionId: string): unknown[] => [{ session: { sessionId } }],
  sessionQueueChange: (sessionId: string): unknown[] => [{ session: { sessionId } }],
  rateLimitDecision: (sessionId: string): unknown[] => [{ session: { sessionId } }],
  forkSessionFromResponse: (sessionId: string): unknown[] => [{ sessionId }],
  setSessionTitle: (sessionId: string): unknown[] => [sessionId],
  readGuide: (): unknown[] => [],
  prGenerateGuides: (): unknown[] => [],
}
export type ToolCommand = keyof typeof COMMAND_ARGS

export async function assertToolMay(command: ToolCommand, sessionId = ''): Promise<void> {
  await assertRpcAccess(command, requireToolPrincipal(), COMMAND_ARGS[command](sessionId), resourceAccess ?? undefined)
}

export async function toolMayRead(resource: ShareResource): Promise<boolean> {
  const principal = workspaceToolAuthority()
  if (!principal || !roleOfResource) return false
  return (await roleOfResource(principal, resource)) !== 'none'
}

export async function toolActionRefusal(toolName: string, principal: Principal, action: Permission | ResourceActionPath, resource: AccessResource | null): Promise<string | null> {
  const refusal = await authorize(principal, action, resource, { name: toolName, resources: resourceAccess ?? undefined })
  return refusal?.detail ?? null
}
