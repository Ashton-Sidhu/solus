import { subjectKey, type MachineDeletionNotice, type MachineNoticeRecipient, type NotificationSubjectOf } from '@solus/contracts/notifications'
import { getDatabase } from '../db/database'
import { hasOpenEvent, notify, resolve } from '../data/notifications/store'

const DAY_TEXT = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' })

function sessionsText({ sessions, otherSessions }: MachineNoticeRecipient): string {
  const others = otherSessions === 0 ? '' : `${otherSessions} other ${otherSessions === 1 ? 'session' : 'sessions'}`
  if (sessions.length === 0) return others ? ` It has ${others}.` : ''
  return ` Its sessions: ${sessions.join(', ')}${others ? `, and ${others}` : ''}.`
}

export async function noticeMachineDeletion({ organizationId, recipients, hostId, machine, service, deletesAt }: MachineDeletionNotice): Promise<void> {
  const subject: NotificationSubjectOf<'machine'> = { kind: 'machine', hostId }
  const eventId = `machine-deletion:${hostId}:${deletesAt}`
  await getDatabase().transaction(async (tx) => {
    const told = new Map<string, MachineNoticeRecipient>()
    for (const recipient of recipients) {
      if (told.has(recipient.userId)) continue
      if (deletesAt === null || !await hasOpenEvent(tx, organizationId, recipient.userId, eventId)) told.set(recipient.userId, recipient)
    }
    await resolve(tx, organizationId, subjectKey(subject), { recipients: [...told.keys()] })
    if (deletesAt === null) return
    for (const recipient of told.values()) {
      await notify(tx, {
        organizationId,
        eventId,
        recipients: [recipient.userId],
        title: machine,
        text: `Solus deletes this machine of ${service} on ${DAY_TEXT.format(deletesAt)} (UTC), with the work on it that is not pushed.${sessionsText(recipient)} Open the machine and select Keep this machine to keep it.`,
        by: { kind: 'system' },
        subject,
        facts: { kind: 'machine.deletion_planned', deletesAt, service, sessions: recipient.sessions, otherSessions: recipient.otherSessions },
      })
    }
  })
}
