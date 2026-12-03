import type { User } from '@solus/contracts/user'
import { expect, it } from 'vite-plus/test'
import { TranscriptModel } from './transcript-model'

// docs/plans/provider-terms-compliance.md decisions 3 and 4: the cards and the
// composer need to know whose turn asks and whose turn runs.

const bob: User = { id: { kind: 'account', accountId: 'bob' }, displayName: 'Bob Stone' }

it('keeps the author of the turn on its permission and question cards', () => {
  const model = new TranscriptModel('s')
  model.apply({ type: 'permission_request', questionId: 'p1', toolName: 'Bash', options: [], turnAuthor: bob })
  model.apply({ type: 'question_request', questionId: 'q1', questions: [{ question: 'Which?', options: [], multiSelect: false }], turnAuthor: bob })
  expect(model.permissions[0]?.turnAuthor).toEqual(bob)
  expect(model.questions[0]?.turnAuthor).toEqual(bob)
})

it('gives a card of the host own work no author', () => {
  const model = new TranscriptModel('s')
  model.apply({ type: 'permission_request', questionId: 'p1', toolName: 'Bash', options: [] })
  expect(model.permissions[0]?.turnAuthor).toBeUndefined()
})

it('reads the author of the latest turn from its prompt', () => {
  const model = new TranscriptModel('s')
  model.apply({ type: 'user_message', text: 'Fix it', author: bob })
  expect(model.latestTurnAuthor).toEqual(bob)
  // A wake that no person sent is the host's own work.
  model.apply({ type: 'user_message', text: 'Background command finished' })
  expect(model.latestTurnAuthor).toBeNull()
})

it('reads the author of the latest turn from history', () => {
  const model = TranscriptModel.fromHistory('s', {
    messages: [{ role: 'user', content: 'Fix it', timestamp: 1, author: bob }],
    before: null,
  })
  expect(model.latestTurnAuthor).toEqual(bob)
})
