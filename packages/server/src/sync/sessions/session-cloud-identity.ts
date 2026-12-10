import { formatSessionCloudScope } from '@solus/contracts/session-repositories'
import type { SessionRecord } from '@solus/contracts/types'
import { isOrganizationWork } from '../../data/sessions/session-records'
import { cloudOrganizationId } from '../../host/machine-kind'
import type { SessionCloudIdentity } from './session-remote-access'

export function sessionCloudIdentity(record: SessionRecord | null, accountId: string): SessionCloudIdentity {
  const organizationId = isOrganizationWork(record) ? record.organizationId : cloudOrganizationId()
  return {
    cloudScope: organizationId ? formatSessionCloudScope('organization', organizationId) : formatSessionCloudScope('person', accountId),
    actorUserId: accountId,
  }
}
