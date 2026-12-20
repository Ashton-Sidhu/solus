import { isEventOn } from '@solus/contracts/notifications'
import type { NotificationAction, SubjectModule } from './subject-module'

export const automationSubject: SubjectModule<'automation'> = {
  target: ({ subject }) => subject.sessionId
    ? { kind: 'session', sessionId: subject.sessionId }
    : { kind: 'automation', automationId: subject.automationId },
  headline: ({ facts }) => facts.status === 'succeeded' ? 'Run finished' : facts.status === 'failed' ? 'Run failed' : 'Run cancelled',
  actions({ head }, live) {
    if (!live || !isEventOn('automation', head)) return []
    const { automationId } = head.subject
    const enabled = live.isEnabled
    const actions: NotificationAction[] = [
      {
        id: 'run-again', label: 'Run again', primary: true,
        run: async (api) => {
          if (!await api.automationRun(automationId)) throw new Error('This automation is paused or deleted.')
        },
      },
      {
        id: 'toggle', label: enabled ? 'Pause' : 'Resume',
        run: async (api) => {
          if (!await api.automationSetEnabled(automationId, !enabled)) throw new Error('This automation is deleted.')
        },
      },
    ]
    return actions.filter(action => action.id === 'toggle' ? live.mayEdit : enabled && live.mayRun)
  },
}
