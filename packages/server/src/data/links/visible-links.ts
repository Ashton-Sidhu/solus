import { sql, type SQL } from 'drizzle-orm'
import { visibleTo } from '../../admission/access'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { isHostAdmin, recordScopeOf } from '../../admission/principal'
import { scopeClause } from '../scope'
import { session } from '../sessions/schema'
import { workspaceResourceVisibility } from '../tasks/resource-visibility'
import { works } from '../works/schema'

export function seesWholeScope(actor: Actor): boolean {
  return actor.principal.kind === 'system' || isHostAdmin(actor.principal)
}

export function visibleSessionId(actor: Actor, sessionId: SQL, organization: SQL): SQL {
  const inScope = scopeClause(recordScopeOf(actor.principal), organization)
  if (seesWholeScope(actor)) return inScope
  return sql`(${inScope} AND EXISTS (SELECT 1 FROM ${session} AS visible_session WHERE visible_session.session_id = ${sessionId}
    AND ${visibleTo(actor, 'session', {
      id: sql`visible_session.session_id`,
      organization: sql`visible_session.organization_id`,
      owner: sql`visible_session.created_by`,
    }, Date.now(), 'read.transcript')}))`
}

function visibleWorkId(actor: Actor, workId: SQL): SQL {
  return sql`EXISTS (SELECT 1 FROM ${works} AS visible_work WHERE visible_work.id = ${workId}
    AND ${workspaceResourceVisibility(actor.principal, 'work', {
      id: sql`visible_work.id`,
      organization: sql`visible_work.organization_id`,
      owner: sql`visible_work.created_by`,
    })})`
}

interface IssueTargetColumns {
  kind: SQL
  scope: SQL
  key: SQL
  organization: SQL
  owner: SQL
  issueId: SQL
}

export function visibleIssueTarget(actor: Actor, target: IssueTargetColumns): SQL {
  const inScope = scopeClause(recordScopeOf(actor.principal), target.organization)
  if (seesWholeScope(actor)) return inScope
  const person = ownerKeyOf(actor)
  return sql`(${inScope} AND CASE ${target.kind}
    WHEN 'session' THEN ${visibleSessionId(actor, target.key, target.organization)}
    WHEN 'plan' THEN ${visibleSessionId(actor, target.scope, target.organization)}
    WHEN 'work' THEN ${visibleWorkId(actor, target.key)}
    WHEN 'automation' THEN ${person === null ? sql`1 = 0` : sql`${target.owner} = ${person}`}
    ELSE ${actor.principal.kind === 'guest' ? linkedToVisibleSession(actor, target.issueId) : sql`1 = 1`} END)`
}

export function visibleIssueLink(actor: Actor): SQL {
  return visibleIssueTarget(actor, {
    kind: sql`resource_links.target_kind`,
    scope: sql`resource_links.target_scope`,
    key: sql`resource_links.target_key`,
    organization: sql`resource_links.organization_id`,
    owner: sql`resource_links.created_by`,
    issueId: sql`resource_links.source_id`,
  })
}

export function linkedToVisibleSession(actor: Actor, issueId: SQL): SQL {
  return sql`EXISTS (SELECT 1 FROM resource_links AS session_link WHERE session_link.source_kind = 'issue' AND session_link.source_id = ${issueId}
    AND session_link.target_kind = 'session' AND session_link.status = 'active'
    AND ${visibleSessionId(actor, sql`session_link.target_key`, sql`session_link.organization_id`)})`
}
