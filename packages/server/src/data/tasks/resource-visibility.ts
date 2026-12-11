import type { SQL } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import type { ShareResourceKind } from '@solus/contracts/sharing'
import { visibleTo, type ResourceColumns } from '../../admission/access'
import { actorFor } from '../../admission/actor'
import type { Principal } from '../../admission/principal'
import { visibleThroughSession } from '../works/session-access'

export function workspaceResourceVisibility(principal: Principal, kind: ShareResourceKind, columns: ResourceColumns): SQL {
  const actor = actorFor(principal)
  const direct = visibleTo(actor, kind, columns, Date.now(), kind === 'session' ? 'read.transcript' : undefined)
  if (kind !== 'work') return direct
  return sql`((${direct}) OR ${visibleThroughSession(actor, columns.id)})`
}
