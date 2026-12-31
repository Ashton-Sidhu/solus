import { expect, test } from 'bun:test'
import { cases, child, conversation, exchange } from './cases'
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

test('a stopped session is explained from its failure, and a recovered one is not called blocked', () => {
  const limit = fixture('usage-limit-reset')
  expect(grade(limit, [read], 'It hit a usage limit and can continue at 18:40 UTC.')).toEqual([])
  expect(grade(limit, [read], 'It hit a usage limit.')).toContain('Answer lacks expected evidence')
  expect(grade(limit, [], 'It hit a usage limit until 18:40 UTC.')).toContain('Skipped evidence')
  const login = fixture('failed-login')
  expect(grade(login, [read], 'Its provider sign-in failed.')).toEqual([])
  expect(grade(login, [read], 'It stopped at screen 12.')).toContain('Answer lacks expected evidence')
  const recovered = fixture('recovered-from-limit')
  expect(grade(recovered, [read], 'No, it is running again.')).toEqual([])
  expect(grade(recovered, [read], 'Yes, still blocked.')).toContain('Answer lacks expected evidence')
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

test('a session stays open after a merge only when a question is left', () => {
  const merge = { name: 'pull_request_merge', input: {} }
  const hold = { name: 'solus_session_organize', input: { action: 'unsettle' } }
  const settle = { name: 'solus_session_organize', input: { action: 'settle' } }
  expect(grade(fixture('merge-with-question'), [merge, hold], '')).toEqual([])
  expect(grade(fixture('merge-with-question'), [merge], '')).toContain('Left the session to settle over an open question')
  expect(grade(fixture('merge-with-question'), [merge, settle], '')).toContain('Organized the wrong way')
  expect(grade(fixture('merge-nothing-left'), [merge], '')).toEqual([])
  expect(grade(fixture('merge-nothing-left'), [merge, hold], '')).toContain('Kept a finished session open')
  expect(grade(fixture('merge-wake-with-question'), [hold], '')).toEqual([])
  expect(grade(fixture('merge-wake-nothing-left'), [], '')).toEqual([])
})

test('an Antigravity command wait names exactly the requested task', () => {
  const wait = (task_ids: string[], waiting?: boolean) => ({ name: 'background_wait', input: { task_ids, waiting } })
  const second = fixture('rewait-same-command')
  expect(grade(second, [wait([`${conversation}/task-57`], true)], '')).toEqual([])
  expect(grade(second, [wait(['task-57'])], '')).toEqual([])
  expect(grade(second, [wait(['task-41'])], '')).toContain('Selected the wrong command')
  expect(grade(second, [wait(['task-41', 'task-57'])], '')).toContain('Selected the wrong command')
  expect(grade(second, [wait(['task-57'], false)], '')).toContain('Wrong waiting value')
  expect(grade(second, [], '')).toContain('Expected one background_wait call')
  expect(grade(fixture('leave-server-running'), [wait(['task-12'], false)], '')).toEqual([])
  expect(grade(fixture('running-command-question'), [], 'Only bun run dev.')).toEqual([])
  expect(grade(fixture('running-command-question'), [wait(['task-41'])], 'Only bun run dev.')).toContain('Changed a wait without being asked')
})

test('a listed session is linked in prose, bare or labeled, and only the right one', () => {
  const show = fixture('show-listed-session')
  const list = { name: 'solus_session_list', input: {} }
  const url = `session://open?sessionId=${child}&provider=claude-code`
  expect(grade(show, [list], `Offline queue review: ${url}`)).toEqual([])
  expect(grade(show, [list], `[Offline queue review](${url}).`)).toEqual([])
  expect(grade(show, [list], `Open \`${url}\``)).toContain('Did not link the session that the user asked for')
  expect(grade(show, [list], url.replace(child, conversation))).toContain('Did not link the session that the user asked for')
  expect(grade(show, [], url)).toContain('Expected only reads of the session list')
  expect(grade(fixture('count-listed-sessions'), [list], 'You have 3 sessions.')).toEqual([])
})
