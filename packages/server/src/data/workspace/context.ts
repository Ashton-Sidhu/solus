import type { ResourceActionPath } from '@solus/contracts/permissions'
import type { SolusApiScope } from '@solus/contracts/solus-api'
import { recordScopeOf, organizationForNew, type RecordScope } from '../../admission/principal'
import { requestAttribution, type WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { actorFor, attributionOf } from '../../admission/actor'
import type { Attribution } from '@solus/contracts/user'
import { SolusApiError } from '../../admission/workspace-error'
import { authorize, type ResourceAccess } from '../../admission/access-policy'
import type { AccessResource } from '../../admission/access'

export function apiScope(context: WorkspaceRequestContext): RecordScope {
  return context.home.kind === 'organization' ? context.home.organizationId : recordScopeOf(context.principal)
}
export function apiOrganization(context: WorkspaceRequestContext): string {
  return context.home.kind === 'organization' ? context.home.organizationId : context.actingAgent?.organizationId ?? organizationForNew(context.principal)
}
export function writerAttribution(context: WorkspaceRequestContext, sessionId: string | null | undefined): Attribution {
  if (context.actingAgent && !context.actingAgent.sessionId && sessionId) return attributionOf(actorFor(context.principal), { sessionId })
  return requestAttribution(context)
}
export function requireScope(context: WorkspaceRequestContext, scope: SolusApiScope): void {
  if (!context.scopes.includes(scope)) throw new SolusApiError(403, 'forbidden', 'This credential does not permit that operation.')
}
export async function requireResource(resources: ResourceAccess, context: WorkspaceRequestContext, resource: AccessResource, verb: ResourceActionPath): Promise<void> {
  const refusal = await authorize(context.principal, verb, resource, { name: `${resource.kind}.${verb}`, resources })
  if (refusal) throw new SolusApiError(404, 'not_found', 'Resource not found.')
}
