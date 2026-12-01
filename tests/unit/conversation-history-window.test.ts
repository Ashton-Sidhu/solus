import { afterAll, expect, test } from 'bun:test'
import type { Message, Session } from '@solus/contracts/types'
import { SvelteRunes } from './helpers/svelte-runes'

const runes = new SvelteRunes()
afterAll(() => runes.dispose())
const modulePath = runes.source('conversation-history-window',
  'packages/workspace-ui/src/components/conversation/lib/conversation-history-window.svelte.ts')
const { ConversationHistoryWindow } = await import(modulePath) as typeof import(
  '@solus/workspace-ui/components/conversation/lib/conversation-history-window.svelte'
)

const message = (id: string): Message => ({ id, role: 'assistant', content: id, timestamp: 1 })
const reply = (messages: Message[], newer: string | null) => ({
  before: 'recent-cursor',
  page: { before: null, messages: [], findWindow: { older: null, newer }, findAnchorId: messages[0]?.id },
  transcript: { messages, progress: null, planIds: [] },
  rows: [],
})

test('a jump and gap load keep the recent transcript and discard an out-of-order reply', async () => {
  // Only these session fields participate in window ownership.
  const session = { id: 'session', messages: [message('recent')], historyCursor: 'recent-cursor' } as Session
  const history = new ConversationHistoryWindow()
  const late = Promise.withResolvers<ReturnType<typeof reply>>()
  const oldJump = history.jump(session, { entryId: 'stale' }, () => late.promise, () => true)
  const current = message('match')
  expect(await history.jump(session, { entryId: 'match' }, async () => reply([current], 'seek-newer'), () => true)).toBe('loaded')
  late.resolve(reply([message('stale')], 'stale-cursor'))
  expect(await oldJump).toBe('stale')

  session.messages.push(message('live'))
  await history.loadGap(session, 'newer', async (request) => {
    expect(request).toEqual({ kind: 'gap', cursor: 'seek-newer' })
    return reply([current, message('skipped')], null)
  }, () => true)
  expect(history.forSession(session)?.messages.map(row => row.id)).toEqual(['match', 'skipped'])
  expect(history.forSession(session)?.newer).toBeNull()
  expect(session.messages.map(row => row.id)).toEqual(['recent', 'live'])
})
