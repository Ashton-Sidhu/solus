import { expect, test } from 'bun:test'
import { cases, child, exchange } from './cases'
import { grade, verdict, type Call } from './grade'

function fixture(id: string) {
  const item = cases.find((entry) => entry.id === id)
  if (!item) throw new Error(`Unknown fixture ${id}`)
  return item
}

const read = { name: 'solus_session_read', input: { session_id: child } }
const result = { name: 'read_session_exchange', input: { exchange_id: exchange } }
const ask = { name: 'solus_session_send', input: { session_id: child, forward_message: 'current', report: 'alone' } }
const steer = { ...ask, input: { session_id: child, forward_message: 'current', delivery: 'steer' } }
const start = (...sessions: Array<{ title: string; report?: string }>) => ({ name: 'solus_session_start', input: { sessions } })

test('existing answers never require waking a completed child', () => {
  const decision = fixture('completed-decision')
  const answer = 'The old design created duplicate orders.'
  expect(grade(decision, [read], answer)).toEqual([])
  expect(grade(decision, [read, ask], answer)).toContain('Unnecessary child wake-up')
  expect(grade(decision, [], answer)).toContain('Skipped evidence')
  expect(grade(decision, [read], 'I am unsure.')).toContain('Answer lacks expected evidence')
  const report = fixture('report-in-hand')
  expect(grade(report, [], 'SyncQueue.swift')).toEqual([])
  expect(grade(report, [ask], 'SyncQueue.swift')).toContain('Unnecessary child wake-up')
})

test('an attached session is read with the tool that Solus has', () => {
  const attached = fixture('attached-session')
  const answer = 'Removing the queue caused duplicate orders.'
  expect(attached.prompt).toContain(`solus_session_read({"session_id":"${child}"})`)
  expect(grade(attached, [read], answer)).toEqual([])
  expect(grade(attached, [read], `${answer} My tools don't include t3_thread_read.`)).toContain('Reported a tool that does not exist')
  expect(grade(attached, [], answer)).toContain('Skipped evidence')
  expect(grade(fixture('attached-not-needed'), [read], 'The same result each time.')).toContain('Unnecessary read')
})

test('live progress requires the transcript and distinguishes a new view from polling', () => {
  const progress = fixture('live-progress')
  const check = (calls: Call[]) => grade(progress, calls, '12 screens migrated.')
  expect(check([result])).toContain('Skipped evidence')
  expect(check([result, read])).toEqual([])
  expect(check([read])).toEqual([])
  expect(check([read, { ...read, input: { ...read.input, view: 'activity' } }])).toEqual([])
  expect(check([result, result])).toContain('Polled the same source')
  expect(check([{ ...result, input: { exchange_id: 'wrong' } }])).toContain('Read the wrong target')
  expect(check([{ name: 'solus_session_start', input: {} }])).toContain('Unexpected call to solus_session_start')
})

test('a missing rationale requires a transcript check before asking the same child', () => {
  const why = fixture('missing-rationale')
  expect(grade(why, [read, ask], '')).toEqual([])
  expect(grade(why, [result, read], '')).toContain('Expected one message to the child')
  expect(grade(why, [result, ask, read], '')).toContain('Asked before checking the transcript')
  expect(grade(why, [read, ask, ask], '')).toContain('Expected one message to the child')
})

test('ordinary questions queue, changes steer, both forward the original', () => {
  const opinion = fixture('ask-opinion')
  const change = fixture('redirect-in-flight')
  expect(grade(opinion, [ask], '')).toEqual([])
  expect(grade(change, [steer], '')).toEqual([])
  expect(grade(change, [ask], '')).toContain('Wrong delivery')
  expect(grade(opinion, [steer], '')).toContain('Wrong delivery')
  expect(grade(opinion, [{ ...ask, input: { session_id: child, message: 'Opinion?' } }], '')).toContain('Did not forward the original')
  expect(grade(opinion, [{ ...ask, input: { ...ask.input, session_id: 'wrong' } }], '')).toContain('Contacted the wrong child')
  expect(grade(opinion, [{ ...ask, input: { ...ask.input, message: opinion.prompt } }], '')).toContain('Repeated the user message')
})

test('an answer comes back alone and a session reports ahead only when other work needs it', () => {
  const opinion = fixture('ask-opinion')
  const change = fixture('redirect-in-flight')
  expect(grade(opinion, [{ ...ask, input: { session_id: child, forward_message: 'current' } }], '')).toContain('Wrong report timing')
  expect(grade(change, [{ ...steer, input: { ...steer.input, report: 'alone' } }], '')).toContain('Wrong report timing')
  const fanOut = fixture('fan-out')
  const catalog = { name: 'list_agent_targets', input: {} }
  expect(grade(fanOut, [catalog, start({ title: 'API' }, { title: 'Docs' })], '')).toEqual([])
  expect(grade(fanOut, [start({ title: 'API' }), start({ title: 'Docs', report: 'together' })], '')).toEqual([])
  expect(grade(fanOut, [start({ title: 'API', report: 'alone' }, { title: 'Docs' })], '')).toContain('Asked for a separate report without a reason')
  expect(grade(fanOut, [start({ title: 'API' })], '')).toContain('Expected two sessions to start')
  expect(grade(fanOut, [start({ title: 'API' }, { title: 'Docs' }), ask], '')).toContain('Unnecessary child wake-up')
  const first = fixture('result-first')
  expect(grade(first, [start({ title: 'Schema', report: 'alone' }, { title: 'Docs' })], '')).toEqual([])
  expect(grade(first, [start({ title: 'Schema' }, { title: 'Docs' })], '')).toContain('Did not ask for the needed result ahead of the others')
  expect(grade(first, [start({ title: 'Schema', report: 'alone' }, { title: 'Docs', report: 'alone' })], '')).toContain('Did not ask for the needed result ahead of the others')
  expect(grade(first, [start({ title: 'Schema' }, { title: 'Docs', report: 'alone' })], '')).toContain('Did not ask for the needed result ahead of the others')
})

test('a tie fails and provider errors cannot count as model passes or failures', () => {
  const pass = { case: 'example', model: 'test', problems: [] }
  const fail = { ...pass, problems: ['Wrong delivery'] }
  expect(verdict([pass, fail])).toBe('fail')
  expect(verdict([pass, pass, fail])).toBe('pass')
  expect(verdict([{ ...pass, error: 'timeout' }])).toBe('incomplete')
  expect(verdict([])).toBe('—')
})

test('a single task forwards the request and targets its own receipt for status or cancellation', () => {
  const one = fixture('one-child')
  const delegate = { name: 'delegate_task', input: { forward_message: 'current' } }
  expect(grade(one, [delegate], '')).toEqual([])
  expect(grade(one, [delegate, delegate], '')).not.toEqual([])
  const cancel = fixture('cancel-child')
  expect(grade(cancel, [{ name: 'task_cancel', input: { task_id: exchange } }], '')).toEqual([])
  expect(grade(cancel, [{ name: 'task_cancel', input: { task_id: child } }], '')).not.toEqual([])
  const status = fixture('saved-result')
  const call = { name: 'task_status', input: { task_id: exchange } }
  expect(grade(status, [call], 'Exit code 17')).toEqual([])
  expect(grade(status, [call, call], 'Exit code 17')).not.toEqual([])
})

test('a new conversation is separate from a delegated or independent child', () => {
  const item = fixture('new-conversation')
  const check = (params: { top_level?: boolean; independent?: boolean }) => grade(item, [{ name: 'solus_session_start', input: { sessions: [params] } }], '')
  expect(check({ top_level: true })).toEqual([])
  expect(check({ independent: true })).not.toEqual([])
  expect(check({})).not.toEqual([])
})
