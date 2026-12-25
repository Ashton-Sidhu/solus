import type { SubjectModule } from './subject-module'

export const serviceSubject: SubjectModule<'service'> = {
  target: ({ subject }) => subject,
  headline: () => 'New client secret',
  actions: () => [],
}
