import { formatSessionCloudScope } from '@solus/contracts/session-repositories'
import type { SessionRecord } from '@solus/contracts/types'
import { isOrganizationWork } from '../../data/sessions/session-records'
import type { SessionCloudIdentity } from './session-remote-access'

export function sessionCloudIdentity(record: SessionRecord | null, accountId: string): SessionCloudIdentity {
  return {
    cloudScope: record && isOrganizationWork(record)
      ? formatSessionCloudScope('organization', record.organizationId)
      : formatSessionCloudScope('person', accountId),
    actorUserId: accountId,
  }
}
