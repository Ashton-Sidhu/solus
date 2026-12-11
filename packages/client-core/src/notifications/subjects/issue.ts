import { isEventOn } from '@solus/contracts/notifications'
import type { NotificationAction, SubjectModule } from './subject-module'

export const issueSubject: SubjectModule<'issue'> = {
  target: ({ subject }) => subject,
  headline({ facts }) {
    switch (facts.kind) {
      case 'issue.assigned': return 'Assigned to you'
      case 'mention': return 'Mentioned you'
    }
  },
  actions({ ask, head }, live) {
    const actions: NotificationAction[] = []
    if (live && ask && isEventOn('issue', ask) && ask.facts.kind === 'issue.assigned') {
      actions.push({ id: 'start-session', label: 'Start a session', primary: true, run: () => live.startSession() })
    }
    if (isEventOn('issue', head) && head.facts.kind === 'mention') {
      const { issueId } = head.subject
      const reply: NotificationAction = {
        id: 'reply', label: 'Reply', input: 'text',
        run: async (api, body) => { await api.issuesComment(issueId, { draft: { body } }) },
      }
      if (actions.length === 0) reply.primary = true
      actions.push(reply)
    }
    return actions
  },
}
