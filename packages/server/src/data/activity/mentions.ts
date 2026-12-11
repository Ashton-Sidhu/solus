import type { ActivitySubject } from '@solus/contracts/activity'
import { mentionedPeople } from '@solus/contracts/mentions'
import type { PlanComment } from '@solus/contracts/types'
import { parseUserKey, type Attribution } from '@solus/contracts/user'
import type { Db } from '../../db/database'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { appendActivity, newActivity } from './activity'
import { notify } from '../notifications/store'
import { hostKeyOf } from '../../host/host-user'

function lineNaming(text: string, userId: string): string {
  return text.split('\n').find((line) => mentionedPeople(line).some((mention) => mention.userId === userId)) ?? ''
}

export async function recordNewMentions(
  db: Db,
  organizationId: string,
  subject: ActivitySubject & { title: string },
  by: Attribution,
  previous: string,
  text: string,
  threadId?: string,
): Promise<void> {
  if (organizationId === LOCAL_ORGANIZATION_ID) return
  const before = new Set(mentionedPeople(previous).map((mention) => mention.userId))
  for (const { userId: namedId } of mentionedPeople(text)) {
    if (before.has(namedId)) continue
    const mention = { userId: hostKeyOf(namedId) }
    const activity = newActivity({ kind: subject.kind, id: subject.id }, by, threadId ? { kind: 'mentioned', userId: parseUserKey(mention.userId), threadId } : { kind: 'mentioned', userId: parseUserKey(mention.userId) })
    await appendActivity(organizationId, activity, db)
    if (subject.kind === 'session') continue
    await notify(db, {
      organizationId, eventId: `mention:${activity.id}`, recipients: [mention.userId], by,
      ...(subject.kind === 'work'
        ? { subject: { kind: 'work', workId: subject.id, threadId }, facts: { kind: 'mention' } }
        : { subject: { kind: 'issue', issueId: subject.id }, facts: { kind: 'mention' } }),
      title: subject.title, text: threadId ? text : lineNaming(text, namedId),
    })
  }
}

export async function recordThreadMentions(
  db: Db,
  organizationId: string,
  subject: ActivitySubject & { title: string },
  by: Attribution,
  before: readonly PlanComment[],
  after: readonly PlanComment[],
): Promise<void> {
  if (organizationId === LOCAL_ORGANIZATION_ID) return
  const previousText = new Map<string, string>()
  for (const thread of before) {
    previousText.set(thread.id, thread.comment)
    for (const reply of thread.replies ?? []) previousText.set(reply.id, reply.text)
  }
  for (const thread of after) {
    const messages = [{ id: thread.id, text: thread.comment }, ...(thread.replies ?? []).map((reply) => ({ id: reply.id, text: reply.text }))]
    for (const message of messages) {
      const previous = previousText.get(message.id) ?? ''
      if (previous === message.text) continue
      await recordNewMentions(db, organizationId, subject, by, previous, message.text, thread.id)
    }
  }
}
