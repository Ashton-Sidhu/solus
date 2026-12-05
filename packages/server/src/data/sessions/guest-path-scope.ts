import { isInsideRoot } from '../../paths'
import { getIndexedSession } from '../../db/session-indexer'
import { resolveSessionLineageById } from './session-lineage'
import { RpcAccessError } from '../../admission/access-policy'
import type { Principal } from '../../admission/principal'
import type { RpcMethod } from '@solus/contracts/rpc'

export function pathScopeOf(principal: Principal): string | null {
  if (principal.kind !== 'guest') return null
  const { resource } = principal.share
  if (resource.kind !== 'session') return ''
  return resolveSessionLineageById(resource.id)?.active.cwd ?? getIndexedSession(resource.id)?.cwd ?? ''
}

export function assertPathInScope(method: RpcMethod, principal: Principal, path: string | null | undefined): void {
  const scope = pathScopeOf(principal)
  if (scope === null) return
  if (!path || path === '~' || scope === '' || !isInsideRoot(scope, path)) {
    throw new RpcAccessError(method, principal.kind, `"${method}" reaches only the shared session's checkout`)
  }
}
