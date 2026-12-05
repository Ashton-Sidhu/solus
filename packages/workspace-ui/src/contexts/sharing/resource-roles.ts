import { SvelteMap } from 'svelte/reactivity'
import { standingAllows, type ResourceActionPath, type ResourceRef, type ResourceStanding } from '@solus/contracts/permissions'
import { shareResourceKindSchema, type ResourceRole, type ShareList, type ShareResource } from '@solus/contracts/sharing'

export const VIEW_ONLY_REASON = 'Shared with you to view.'

export const SUGGEST_ONLY_REASON = 'Suggest a message…'

export const NOT_YOURS_REASON = 'Only its owner or an administrator can change this.'

interface ShareLists {
  listFor(serverId: string, resource: ShareResource): ShareList | undefined
  load(serverId: string, resource: ShareResource): Promise<ShareList | null>
}



let shares: ShareLists | null = null

export function provideResourceRoles(source: ShareLists): void {
  shares = source
}

const listedRoles = new SvelteMap<string, ResourceRole>()
const asked = new Set<string>()

function keyOf(serverId: string, resource: Pick<ResourceRef, 'kind' | 'id'>): string {
  return `${serverId}|${resource.kind}|${resource.id}`
}

export function rememberRoles(serverId: string, resources: readonly ResourceRef[]): void {
  for (const resource of resources) {
    const key = keyOf(serverId, resource)
    if (resource.role && listedRoles.get(key) !== resource.role) listedRoles.set(key, resource.role)
  }
}

export function resourceRoleFor(serverId: string, resource: ResourceRef): ResourceRole | null {
  return resourceStandingFor(serverId, resource)?.role ?? null
}

export function resourceStandingFor(serverId: string, resource: ResourceRef): ResourceStanding | null {
  if (resource.role && (resource.role !== 'custom' || resource.actions)) return { role: resource.role, actions: resource.actions }
  const listed = resource.role ?? listedRoles.get(keyOf(serverId, resource)) ?? null
  const kind = shareResourceKindSchema.safeParse(resource.kind)
  const source = shares
  if (!kind.success || !source) return listed ? { role: listed } : null
  const shared: ShareResource = { kind: kind.data, id: resource.id }
  const list = source.listFor(serverId, shared)
  if (list) return { role: list.callerRole, actions: list.callerActions }
  const key = keyOf(serverId, resource)
  if ((listed === null || listed === 'custom') && !asked.has(key)) {
    asked.add(key)
    queueMicrotask(() => { void source.load(serverId, shared) })
  }
  return listed ? { role: listed } : null
}

export function resourceMay(serverId: string | null | undefined, resource: ResourceRef | null | undefined, action: ResourceActionPath): boolean {
  if (!serverId || !resource) return true
  const standing = resourceStandingFor(serverId, resource)
  return standing === null || standingAllows(standing, action)
}

export function canDriveSession(serverId: string | null | undefined, sessionId: string | null | undefined, action: ResourceActionPath = 'drive.prompt'): boolean {
  return resourceMay(serverId, sessionId ? { kind: 'session', id: sessionId } : null, action)
}

export type SessionComposerMode = 'prompt' | 'suggest' | 'view'

export function sessionComposerMode(serverId: string | null | undefined, sessionId: string | null | undefined): SessionComposerMode {
  if (canDriveSession(serverId, sessionId, 'drive.prompt')) return 'prompt'
  return canDriveSession(serverId, sessionId, 'drive.propose') ? 'suggest' : 'view'
}
