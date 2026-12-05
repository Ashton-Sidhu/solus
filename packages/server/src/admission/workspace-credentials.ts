import type { SolusApiScope, WorkspaceRecordHome } from '@solus/contracts/solus-api'
import type { Principal } from './principal'
import type { Attribution } from '@solus/contracts/user'
import { actorFor, attributionOf, ownerKeyOf } from './actor'

export interface WorkspaceDelegation { hostId: string }

export interface WorkspaceRequestContext {
  principal: Principal
  home: WorkspaceRecordHome
  scopes: SolusApiScope[]
  delegation?: WorkspaceDelegation
  actingAgent?: { sessionId?: string; organizationId: string; linkWorkToTask?: boolean }
}

export interface WorkspaceAdmission {
  socket(principal: Principal): Promise<WorkspaceRequestContext | null>
  bearer(bearer: string, organizationId: string | undefined): Promise<WorkspaceRequestContext | null>
}

export function requestAttribution(context: WorkspaceRequestContext): Attribution {
  const actor = actorFor(context.principal)
  return context.actingAgent ? attributionOf(actor, { sessionId: context.actingAgent.sessionId ?? '' }) : attributionOf(actor)
}

export function workspaceAuthorityKey(context: WorkspaceRequestContext): string {
  const principal = context.principal
  return JSON.stringify([
    context.home,
    principal.kind,
    ownerKeyOf(actorFor(principal)),
    principal.kind === 'system' ? null : principal.deviceId,
    principal.kind === 'guest' ? principal.share.linkSecretHash : null,
    [...context.scopes].sort(),
    context.delegation?.hostId ?? null,
  ])
}
