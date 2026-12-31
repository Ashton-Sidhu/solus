import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { cases } from './cases'
import { grade } from './grade'
import { replay } from './replay'

const { values } = parseArgs({ options: {
  out: { type: 'string' }, baseline: { type: 'string' }, case: { type: 'string', multiple: true },
  model: { type: 'string', default: 'offline' }, samples: { type: 'string', default: '1' },
} })
const { out, model } = values
if (!out) throw new Error('Use --out <new directory>')
if (model !== 'offline' || values.samples !== '1') throw new Error('Deterministic replay uses --model offline --samples 1')
const cwd = process.env.SOLUS_DATA_DIR
if (!cwd || process.env.SOLUS_TEST_DATABASES !== '1') throw new Error('Run with bun run command-approvals')
const filters = new Set(values.case)
for (const key of filters) {
  if (!cases.some(item => item.id === key || item.pattern === key)) throw new Error(`Unknown case or pattern: ${key}`)
}
const selected = cases.filter(item => !filters.size || filters.has(item.id) || filters.has(item.pattern))
const score = z.object({ case: z.string(), problems: z.array(z.string()), error: z.string().optional() })
type Score = z.infer<typeof score>
const baseline = new Map<string, Score>()
if (values.baseline) {
  for (const line of readFileSync(values.baseline, 'utf8').trim().split('\n')) {
    const row = score.parse(JSON.parse(line))
    baseline.set(row.case, row)
  }
}
mkdirSync(dirname(out), { recursive: true })
mkdirSync(out)
const current = new Map<string, Score>()
for (const item of selected) {
  const { id, ...scenario } = item
  const meta = { case: id, model, sample: 1, ...scenario }
  const result = await replay(item, cwd).then(observed => ({
    ...meta, observed, problems: grade(item, observed),
  }), error => ({ ...meta, problems: [], error: String(error) }))
  appendFileSync(join(out, 'results.ndjson'), JSON.stringify(result) + '\n')
  current.set(item.id, result)
}

const history = selected.filter(item => item.session !== null)
const sessions = new Set(history.map(item => item.session))
const rows = [...current.values()]
const count = (problem: string) => rows.filter(row => row.problems.includes(problem)).length
function passed(scores: Map<string, Score>, ids: string[]) {
  if (!ids.length) return '—'
  const group = ids.map(id => scores.get(id))
  if (group.some(row => !row || row.error)) return scores.size ? 'incomplete' : '—'
  return `${group.filter(row => row?.problems.length === 0).length}/${group.length}`
}
const controls = selected.filter(item => item.session === null)
const totals = (label: string, items: typeof selected) => {
  const ids = items.map(item => item.id)
  return `| ${label} | ${passed(baseline, ids)} | ${passed(current, ids)} |`
}
const affected = new Set(history.filter(item => current.get(item.id)?.problems.includes('Unnecessary prompt')).map(item => item.session))
const summary = [
  '# Claude command approvals',
  '',
  `Offline replay · ${sessions.size} source sessions · $0`,
  '',
  '| Cases | Baseline passed | Current passed |',
  '| --- | --- | --- |',
  totals('Historical events', history),
  totals('Controls', controls),
  totals('Overall', selected),
  '',
  `Unnecessary prompts ${count('Unnecessary prompt')} · Missed approvals ${count('Missed approval')} · Errors ${rows.filter(row => row.error).length}`,
  '',
  `Source sessions with unnecessary prompts · ${affected.size} of ${sessions.size}`,
  '',
  '| Command pattern | Baseline passed | Current passed | Problems |',
  '| --- | --- | --- | --- |',
  ...[...new Set(selected.map(item => item.pattern))].map(pattern => {
    const ids = selected.filter(item => item.pattern === pattern).map(item => item.id)
    const issues = ids.flatMap(id => current.get(id)?.problems ?? [])
    return `| ${pattern} | ${passed(baseline, ids)} | ${passed(current, ids)} | ${[...new Set(issues)].join(', ')} |`
  }),
].join('\n')
writeFileSync(join(out, 'summary.md'), summary + '\n')
console.log(summary)
if (rows.some(row => row.error)) process.exitCode = 1
