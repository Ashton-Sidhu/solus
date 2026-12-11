import { isEventOn, type SolusNotification } from '@solus/contracts/notifications'
import { randomId } from '../../random-id'
import type { NotificationAction, SubjectModule } from './subject-module'

export const workSubject: SubjectModule<'work'> = {
  target: ({ subject }) => subject,
  headline({ facts }) {
    switch (facts.kind) {
      case 'work.review_requested': return 'Review requested'
      case 'work.review_decided':
        return facts.decision === 'approved' ? 'Approved' : facts.decision === 'changes_requested' ? 'Changes requested' : 'Review comment'
      case 'mention': return 'Mentioned you'
    }
  },
  actions(notification) {
    const review = reviewActions(notification)
    const reply = replyAction(notification)
    if (!reply) return review
    if (review.length === 0) reply.primary = true
    return [...review, reply]
  },
}

function reviewActions({ ask }: SolusNotification): NotificationAction[] {
  if (!ask || !isEventOn('work', ask) || ask.facts.kind !== 'work.review_requested') return []
  const { workId, revisionId } = ask.subject
  if (revisionId === undefined) return []
  const target = { kind: 'revision' as const, revisionId }
  return [
    { id: 'approve', label: 'Approve', primary: true, run: async (api) => { await api.workReviewDecide(workId, { target, decision: 'approved' }) } },
    {
      id: 'request-changes', label: 'Request changes', input: 'text',
      run: async (api, summary) => { await api.workReviewDecide(workId, { target, decision: 'changes_requested', summary }) },
    },
  ]
}

function replyAction({ head }: SolusNotification): NotificationAction | null {
  if (!isEventOn('work', head) || head.facts.kind !== 'mention') return null
  const { workId, threadId } = head.subject
  if (!threadId) return null
  return {
    id: 'reply', label: 'Reply', input: 'text',
    run: async (api, text) => { await api.applyWorkComment(workId, { kind: 'reply', commentId: threadId, reply: { id: randomId(), text } }) },
  }
}
