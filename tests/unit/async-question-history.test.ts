import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import { questionReply } from '@solus/contracts/question-history'

mock.module('node:sqlite', () => ({ DatabaseSync }))
const previousDataDir = process.env.SOLUS_DATA_DIR
const dataDir = mkdtempSync(join(tmpdir(), 'solus-question-history-'))
let db: typeof import('@solus/server/db')
let store: typeof import('@solus/server/data/sessions/async-questions')
beforeAll(async () => {
  process.env.SOLUS_DATA_DIR = dataDir
  db = await import('@solus/server/db')
  store = await import('@solus/server/data/sessions/async-questions')
})
afterAll(() => {
  db.closeDb()
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
  rmSync(dataDir, { recursive: true, force: true })
})

const questions = [{ id: '0', question: 'Which branch?', options: [{ label: 'main' }], multiSelect: false }]
function save(sessionId: string) {
  const questionId = `codex-async:${sessionId}:ask`
  store.asyncQuestionStore.saveQuestion(sessionId, sessionId, { type: 'question_request', questionId, questions, responseMode: 'message' })
  expect(store.asyncQuestionStore.claim(sessionId, questionId)).not.toBeNull()
  const answer = { questionId, questions, answers: { '0': 'main' } }
  store.asyncQuestionStore.saveAnswer(questionId, answer.answers)
  return answer
}

test('reload restores one Q&A without changing an earlier identical prompt', () => {
  const sessionId = 'reload'
  const answer = save(sessionId)
  store.asyncQuestionStore.settle(answer.questionId, 'answered')
  db.closeDb()
  const reply = questionReply(answer)
  const messages: SessionLoadMessage[] = [
    { role: 'user', content: reply, timestamp: 1 },
    { role: 'assistant', messageId: 'ask', content: 'Which branch?\n- main', timestamp: 2 },
    { role: 'user', content: reply, timestamp: 3 },
    { role: 'assistant', content: 'Done', timestamp: 4 },
  ]
  store.asyncQuestionStore.restoreAnswers(sessionId, messages)
  expect(messages).toHaveLength(3)
  expect(messages[0]).toMatchObject({ role: 'user', content: reply })
  expect(messages[1]).toMatchObject({ role: 'system', content: '', questionAnswer: answer })
  store.asyncQuestionStore.restoreAnswers(sessionId, messages)
  expect(messages.filter((message) => message.questionAnswer)).toHaveLength(1)
})

test('a reply page restores the answer even when the question is on an older page', () => {
  const answer = save('paged')
  store.asyncQuestionStore.settle(answer.questionId, 'answered')
  const messages: SessionLoadMessage[] = [{ role: 'user', content: questionReply(answer), timestamp: 5 }]
  store.asyncQuestionStore.restoreAnswers('paged', messages)
  expect(messages[0].questionAnswer).toEqual(answer)
})

test('failed delivery remains pending and cannot turn a user message into a receipt', () => {
  const answer = save('failed')
  store.asyncQuestionStore.settle(answer.questionId, 'pending')
  const messages: SessionLoadMessage[] = [{ role: 'user', content: questionReply(answer), timestamp: 1 }]
  store.asyncQuestionStore.restoreAnswers('failed', messages)
  expect(messages[0].questionAnswer).toBeUndefined()
  expect(store.asyncQuestionStore.pendingQuestions('failed')).toHaveLength(1)
})

test('multiple answers and free text survive reload exactly', () => {
  const sessionId = 'multiple'
  const questionId = `codex-async:${sessionId}:ask`
  const many = [...questions, { id: '1', question: 'Why?', options: [], multiSelect: false }]
  const answer = { questionId, questions: many, answers: { '0': 'main', '1': 'First line\nSecond line' } }
  store.asyncQuestionStore.saveQuestion(sessionId, sessionId, { type: 'question_request', questionId, questions: many })
  store.asyncQuestionStore.claim(sessionId, questionId)
  store.asyncQuestionStore.saveAnswer(questionId, answer.answers)
  store.asyncQuestionStore.settle(questionId, 'answered')
  const messages: SessionLoadMessage[] = [{ role: 'user', content: questionReply(answer), timestamp: 1 }]
  store.asyncQuestionStore.restoreAnswers(sessionId, messages)
  expect(messages[0].questionAnswer).toEqual(answer)
})

test('an older question-only page does not repeat an already answered question', () => {
  const answer = save('older-page')
  store.asyncQuestionStore.settle(answer.questionId, 'answered')
  const messages: SessionLoadMessage[] = [{ role: 'assistant', messageId: 'ask', content: 'Which branch?', timestamp: 1 }]
  store.asyncQuestionStore.restoreAnswers('older-page', messages)
  expect(messages).toEqual([])
})

test('several open questions can be answered in reverse order', () => {
  const sessionId = 'reverse'
  const answers = ['First?', 'Second?'].map((question, index) => {
    const questionId = `codex-async:${sessionId}:ask-${index}`
    const items = [{ id: '0', question, options: [], multiSelect: false }]
    const answer = { questionId, questions: items, answers: { '0': 'yes' } }
    store.asyncQuestionStore.saveQuestion(sessionId, sessionId, { type: 'question_request', questionId, questions: items })
    store.asyncQuestionStore.claim(sessionId, questionId)
    store.asyncQuestionStore.saveAnswer(questionId, answer.answers)
    store.asyncQuestionStore.settle(questionId, 'answered')
    return answer
  })
  const messages: SessionLoadMessage[] = answers.toReversed().map((answer) => ({ role: 'user', content: questionReply(answer), timestamp: 1 }))
  store.asyncQuestionStore.restoreAnswers(sessionId, messages)
  expect(messages.map((message) => message.questionAnswer)).toEqual(answers.toReversed())
})

const DAY_MS = 24 * 60 * 60 * 1000

test('a settled question is kept thirty days, then pruned with the exchange receipts', async () => {
  // WHY: `async_questions` had no delete path, and the boot reset scanned a
  // table that only grew. A settled question is still needed for a while — a
  // reload rebuilds its receipt from it — so it carries the date it may go,
  // and the one sweep that already prunes `run_exchanges` removes it.
  const { RunLedger } = await import('@solus/server/data/sessions/run-ledger')
  const retained = save('retained')
  const reopened = save('reopened')
  const before = Date.now()
  store.asyncQuestionStore.settle(retained.questionId, 'answered')
  store.asyncQuestionStore.settle(reopened.questionId, 'pending')

  const retainedUntil = (questionId: string) => (db.getDb().prepare('SELECT retained_until FROM async_questions WHERE question_id = ?')
    .get(questionId) as { retained_until: number | null }).retained_until
  const until = retainedUntil(retained.questionId)
  expect(until).toBeGreaterThanOrEqual(before + 30 * DAY_MS)
  expect(until).toBeLessThanOrEqual(Date.now() + 30 * DAY_MS)
  // Reopened: the clock never started.
  expect(retainedUntil(reopened.questionId)).toBeNull()

  new RunLedger().loadExchanges(until! - 1)
  expect(retainedUntil(retained.questionId)).toBe(until)

  new RunLedger().loadExchanges(until!)
  expect(db.getDb().prepare('SELECT question_id FROM async_questions WHERE question_id IN (?, ?)').all(retained.questionId, reopened.questionId))
    .toEqual([{ question_id: reopened.questionId }])
})
