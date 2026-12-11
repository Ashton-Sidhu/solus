import { isEventOn } from '@solus/contracts/notifications'
import type { SubjectModule } from './subject-module'

export const automationSubject: SubjectModule<'automation'> = {
  target: ({ subject }) => subject.sessionId
    ? { kind: 'session', sessionId: subject.sessionId }
    : { kind: 'automation', automationId: subject.automationId },
  headline: ({ facts }) => facts.status === 'succeeded' ? 'Run finished' : facts.status === 'failed' ? 'Run failed' : 'Run cancelled',
  actions({ head }, live) {
    if (!live?.isEnabled || !isEventOn('automation', head)) return []
    const { automationId } = head.subject
    return [
      {
        id: 'run-again', label: 'Run again', primary: true,
        run: async (api) => {
          if (!await api.automationRun(automationId)) throw new Error('This automation is paused or deleted.')
        },
      },
      {
        id: 'pause', label: 'Pause',
        run: async (api) => {
          if (!await api.automationSetEnabled(automationId, false)) throw new Error('This automation is deleted.')
        },
      },
    ]
  },
}
