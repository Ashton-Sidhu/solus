import type { SubjectModule } from './subject-module'

const DAY = new Intl.DateTimeFormat('en', { dateStyle: 'medium' })

export const machineSubject: SubjectModule<'machine'> = {
  target: ({ subject }) => subject,
  headline: ({ facts }) => `Deleted on ${DAY.format(facts.deletesAt)}`,
  actions: () => [],
}
