import { subjectKey, type NotificationSubjectOf, type ServiceSecretNotice } from '@solus/contracts/notifications'
import { getDatabase } from '../db/database'
import { notify } from '../data/notifications/store'

export async function noticeServiceSecretRotated({ service, installations }: ServiceSecretNotice): Promise<void> {
  const eventId = `service-secret-rotated:${crypto.randomUUID()}`
  await getDatabase().transaction(async (tx) => {
    for (const { organizationId, installationId, userId } of installations) {
      const subject: NotificationSubjectOf<'service'> = { kind: 'service', installationId }
      await notify(tx, {
        organizationId,
        eventId: `${eventId}:${subjectKey(subject)}`,
        recipients: [userId],
        title: service,
        text: `An administrator of the organization that registered ${service} made a new client secret. Whoever holds it can start runs as ${service} through your installation. Revoke the installation on the Services page of the organization in the Solus console if you do not trust them.`,
        by: { kind: 'system' },
        subject,
        facts: { kind: 'service.client_secret_rotated', service },
      })
    }
  })
}
