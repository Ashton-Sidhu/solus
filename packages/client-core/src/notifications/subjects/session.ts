import { shareRoleLabel } from '../../share-role-label'
import type { SubjectModule } from './subject-module'

export const sessionSubject: SubjectModule<'session'> = {
  target: ({ subject }) => subject,
  headline({ facts }) {
    switch (facts.kind) {
      case 'session.answer_requested': return facts.request.kind === 'permission' ? 'Waiting for your approval' : 'Waiting for your answer'
      case 'session.approval_requested': return 'Waiting for your approval'
      case 'session.question_asked': return 'Waiting for your answer'
      case 'session.plan_ready': return 'Plan ready'
      case 'session.failed': return 'Run failed'
      case 'session.finished': return 'Run finished'
      case 'session.shared': return `Shared with you · ${shareRoleLabel(facts.role)}`
      case 'session.unshared': return 'Removed your access'
    }
  },
  actions: () => [],
}
