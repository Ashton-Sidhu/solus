import { expect, it } from 'vite-plus/test'
import { TranscriptModel } from './transcript-model'

// docs/plans/turn-request.md decision 8: a turn starts at `turn_started`. When
// the phone misses the user message between two turns, the second reply is its
// own row, not text joined to the first ("…help you with?Test message received.").

const replies = (model: TranscriptModel) => model.order.map((id) => model.items.get(id)).flatMap((item) => (item?.kind === 'assistant' ? [item.text] : []))

it('shows two turns with no user message between them as two replies', () => {
  const model = new TranscriptModel('s')
  model.apply({ type: 'turn_started', turnId: 'turn-1', startedAt: 1 })
  model.apply({ type: 'text_chunk', text: 'Hi! What can I help you with?' })
  model.apply({ type: 'turn_started', turnId: 'turn-2', startedAt: 2 })
  model.apply({ type: 'text_chunk', text: 'Test message received.' })
  expect(replies(model)).toEqual(['Hi! What can I help you with?', 'Test message received.'])
})

it('shows a whole reply that follows a streamed one in the turn before', () => {
  const model = new TranscriptModel('s')
  model.apply({ type: 'text_chunk', text: 'Hi! What can I help you with?' })
  model.apply({ type: 'turn_started', turnId: 'turn-2', startedAt: 2 })
  model.apply({ type: 'assistant_message', text: 'Test message received.' })
  expect(replies(model)).toEqual(['Hi! What can I help you with?', 'Test message received.'])
})

it('keeps one turn\'s prose in one reply', () => {
  const model = new TranscriptModel('s')
  model.apply({ type: 'turn_started', turnId: 'turn-1', startedAt: 1 })
  model.apply({ type: 'text_chunk', text: 'One ' })
  model.apply({ type: 'text_chunk', text: 'reply.' })
  model.apply({ type: 'assistant_message', text: 'One reply.' })
  expect(replies(model)).toEqual(['One reply.'])
})
