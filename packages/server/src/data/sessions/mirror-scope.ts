import { formatSessionCloudScope, parseSessionCloudScope } from '@solus/contracts/session-repositories'
import { recordScopeOf, type Principal, type RecordScope } from '../../admission/principal'
import { getSessionRecord } from './session-records'

export function personMirrorScope(accountId: string): string {
  return formatSessionCloudScope('person', accountId)
}

export function personOfMirrorScope(scope: string): string | null {
  const parsed = parseSessionCloudScope(scope)
  return parsed?.kind === 'person' ? parsed.id : null
}

export async function readerMirrorScope(principal: Principal, sessionId: string): Promise<RecordScope> {
  const scope = recordScopeOf(principal)
  if (principal.kind !== 'org-member') return scope
  return await getSessionRecord(scope, sessionId) ? scope : personMirrorScope(principal.userId)
}
