import { sql, type SQL } from 'drizzle-orm'
import type { SessionLinkReason } from '@solus/contracts/session-search'
import type { RecordScope } from '../../admission/principal'
import { getDatabase } from '../../db/database'
import { resourceLinks } from '../links/schema'
import { scopeClause } from '../scope'
import { issues } from '../tasks/schema'
import { sessionsOfPullRequest } from './session-pull-requests'

type Reference =
  | { kind: 'issue' | 'pr' | 'either'; number: number; repo?: string }
  | { kind: 'key' | 'url' | 'linearUrl'; value: string }

function referenceOf(text: string): Reference | null {
  const whole = text.trim()
  const query = /^["“”](.+)["“”]$/.exec(whole)?.[1]?.trim() ?? whole
  const number = /^(?:(pr|pull\s+request|pulls?|issue)\s*#?\s*|#)?([1-9]\d*)$/i.exec(query)
  if (number) {
    const prefix = number[1]?.toLowerCase()
    const kind = prefix === 'issue' ? 'issue' : prefix ? 'pr' : 'either'
    return { kind, number: Number(number[2]) }
  }
  const qualified = /^([\w.-]+\/[\w.-]+)#([1-9]\d*)$/.exec(query)
  if (qualified) return { kind: 'either', number: Number(qualified[2]), repo: qualified[1]!.toLowerCase() }
  if (/^[a-z][a-z\d_]*-\d+$/i.test(query) || /^(?:github:[^:\s]+|(?:jira|linear):[^:\s]+:[^:\s]+)$/.test(query)) return { kind: 'key', value: query }
  return urlReference(query)
}

function urlReference(query: string): Reference | null {
  if (!/^(?:https?:\/\/[^\s/]+|[\w.-]+\.[\w-]+)\/\S+$/i.test(query)) return null
  let url: URL
  try { url = new URL(/^https?:/i.test(query) ? query : 'https://' + query) } catch { return null }
  if (url.username || url.password) return null
  if (url.host === 'github.com') {
    const github = /^\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/([1-9]\d*)(?:\/.*)?$/i.exec(url.pathname)
    return github ? { kind: github[2]!.toLowerCase() === 'pull' ? 'pr' : 'issue', repo: github[1]!.toLowerCase(), number: Number(github[3]) } : null
  }
  const path = url.pathname.replace(/\/+$/, '')
  if (url.host === 'linear.app') {
    const issue = /^\/[^/]+\/issue\/[a-z][a-z\d_]*-\d+(?=\/|$)/i.exec(path)
    if (issue) return { kind: 'linearUrl', value: (url.origin + issue[0]).toLowerCase() }
  }
  if (!path) return null
  return { kind: 'url', value: url.origin + path }
}

function issueIdentity(ref: Reference): SQL {
  if ('number' in ref) {
    const reference = ref.repo
      ? sql`LOWER(issues.reference) = ${ref.repo + '#' + ref.number}`
      : sql`issues.reference LIKE ${'%#' + ref.number}`
    return sql`issues.provider = 'github' AND ${reference}`
  }
  if (ref.kind === 'linearUrl') {
    const prefix = ref.value + '/'
    return sql`LOWER(issues.url) = ${ref.value} OR LOWER(SUBSTR(issues.url, 1, ${prefix.length})) = ${prefix}`
  }
  if (ref.kind === 'url') return sql`issues.url = ${ref.value} OR issues.url = ${ref.value + '/'}`
  return sql`resource_links.source_id = ${ref.value} OR LOWER(issues.reference) = ${ref.value.toLowerCase()}`
}

export async function exactSessionLinks(text: string, scope: RecordScope): Promise<Map<string, SessionLinkReason>> {
  const result = new Map<string, SessionLinkReason>()
  const ref = referenceOf(text)
  if (!ref || ('number' in ref && !Number.isSafeInteger(ref.number))) return result
  if (ref.kind !== 'pr') {
    const rows = await getDatabase().all<{ session_id: string; label: string }>(sql`
      SELECT resource_links.target_key AS session_id, COALESCE(issues.reference, resource_links.source_id) AS label
      FROM ${resourceLinks} LEFT JOIN ${issues} ON issues.id = resource_links.source_id
      WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND resource_links.status = 'active'
        AND resource_links.source_kind = 'issue' AND resource_links.target_kind = 'session' AND (${issueIdentity(ref)})
      ORDER BY resource_links.source_id
    `)
    for (const row of rows) result.set(row.session_id, { field: 'issue', text: row.label })
  }
  if (ref.kind === 'pr' || ref.kind === 'either') {
    const sessions = await sessionsOfPullRequest(ref.repo ? 'github.com/' + ref.repo : null, ref.number, scope)
    for (const id of sessions) result.set(id, { field: 'linkedPullRequest', text: text.trim() })
  }
  return result
}
