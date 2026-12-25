import { expect, test } from 'bun:test'
import { formatExchangeTag } from '@solus/contracts/session-exchange'
import { parseLaunch } from './solus'
import { gallery } from './gallery'
import { cases } from './cases'
import { extract, grade, verdict } from './grade'

const visual = cases.find((entry) => entry.id === 'project-overlap')!
const plain = cases.find((entry) => entry.id === 'one-sentence-latency')!
const answer = '```html render artifact=timeline\n<h1>Two overlaps</h1>\n```'
const good = { name: 'light-736', empty: false, overflow: 0, errors: [] }

test('a visual needs HTML and measurements', () => {
  expect(extract(answer)).toBe('<h1>Two overlaps</h1>')
  expect(grade(visual, answer, [good])).toEqual([])
  expect(grade(visual, 'Two overlaps.', [])).toEqual(['Missing HTML'])
  expect(() => grade(visual, answer, [])).toThrow('No preview')
})

test('one broken viewport fails the sample even when desktop works', () => {
  const phone = { name: 'dark-390', empty: true, overflow: 28, errors: ['script failed'] }
  expect(grade(visual, answer, [good, phone])).toEqual([
    'dark-390 is empty',
    'dark-390 overflows by 28px',
    'dark-390 — script failed',
  ])
})

test('a plain answer must stay a single sentence without a visual', () => {
  expect(grade(plain, 'It got 60 ms slower.', [])).toEqual([])
  for (const text of ['', answer, 'A. B.', '<svg></svg>']) expect(grade(plain, text, [])).toHaveLength(1)
})

test('half or more failed samples fail a case', () => {
  const pass = { problems: [] }
  const fail = { problems: ['missing'] }
  expect(verdict([pass, fail])).toBe('fail')
  expect(verdict([pass, fail, pass])).toBe('pass')
  expect(verdict([fail, pass, fail])).toBe('fail')
  expect(() => verdict([])).toThrow()
})

test('the launch receipt matches actual sessions to the correct sample even if tags arrive out of order', () => {
  const first = formatExchangeTag({ messageId: 'a', sessionId: '1', provider: 'codex', item: 0 })
  const second = formatExchangeTag({ messageId: 'b', sessionId: '2', provider: 'codex', item: 1 })
  const receipt = [
    '1. Session one. codex/model (reasoning: high).',
    '2. Session two. codex/model (reasoning: high).',
    second,
    first,
  ].join('\n')
  expect(parseLaunch(receipt, 2).map((item) => item.exchangeId)).toEqual(['a', 'b'])
  expect(() => parseLaunch(receipt.replace(first, ''), 2)).toThrow('incomplete')
})

test('answers cannot close the script of the parent gallery', () => {
  const payload = '</script><img src="/private/example.png">'
  const html = gallery([
    {
      id: 1,
      case: visual.id,
      prompt: visual.prompt,
      rubric: visual.rubric,
      choices: [{ label: 'A', answer: payload }],
    },
  ])
  expect(html).not.toContain(payload)
  expect(html).toContain('allow-scripts')
  expect(html).not.toContain('allow-same-origin')
})
