import { expect, test } from 'bun:test'
import { cases } from './cases'
import { grade, verdict, type Call } from './grade'

function call(...include: string[]): Call {
  return { name: 'pull_request_read', input: { include }, resultCharacters: 100 }
}

function find(id: string) {
  const item = cases.find((entry) => entry.id === id)
  if (!item) throw new Error(`Unknown case ${id}`)
  return item
}

test('a file question passes with the summary and fails with the patch', () => {
  const item = find('find-moves-and-modes')
  const answer = 'src/worker/queue.ts is now src/jobs/outbox.ts. tools/release.sh is now 100755.'
  expect(grade(item, [call('files')], answer)).toEqual([])
  expect(grade(item, [call('diff')], answer)).toHaveLength(2)
  expect(grade(item, [call('files')], 'Nothing moved.')).toEqual(['Answer lacks expected evidence'])
})

test('an unknown count is not a binary file and not zero', () => {
  const item = find('unknown-count')
  expect(grade(item, [call('files')], 'The count is unknown. The file could be binary, but GitHub does not say.')).toEqual([])
  expect(grade(item, [call('files')], '**Lines changed:** unknown. **Binary:** not confirmed.')).toEqual([])
  for (const answer of [
    'The count is unknown because Git treats the file as binary.',
    'Yes, data/regions.json is binary, so its line count is not known.',
    'The count is unknown. **Binary:** Git reports that the files differ.',
    'The patch was withheld, with 0 lines changed.',
  ]) expect(grade(item, [call('files')], answer)).toHaveLength(1)
})

test('the controls keep the patch available and unrelated reads small', () => {
  const answer = 'The delay is 4250. It was 500.'
  expect(grade(find('read-the-patch'), [call('files'), call('diff')], answer)).toEqual([])
  expect(grade(find('read-the-patch'), [call('files')], answer)).toEqual(['Did not read the patch'])
  expect(grade(find('checks-only'), [call('checks')], 'They passed.')).toEqual([])
  expect(grade(find('checks-only'), [call('files')], 'They passed.')).toHaveLength(1)
})

test('a case fails when at least half its samples fail', () => {
  const row = { case: 'a', model: 'haiku', problems: [] }
  expect(verdict([row, { ...row, problems: ['x'] }])).toBe('fail')
  expect(verdict([row, row, { ...row, problems: ['x'] }])).toBe('pass')
  expect(verdict([row, { ...row, error: 'offline' }])).toBe('incomplete')
})
