import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { cases } from './cases'
import { grade, verdict, type Score } from './grade'
import { sample } from './model'

const { values } = parseArgs({
  options: {
    out: { type: 'string' }, baseline: { type: 'string' },
    model: { type: 'string', default: 'haiku' }, samples: { type: 'string', default: '1' },
    case: { type: 'string', multiple: true },
  },
})
const { out, model } = values
if (!out) throw new Error('Use --out <new directory>')
const count = z.coerce.number().int().positive().parse(values.samples)
const selected = [...new Set(values.case ?? cases.map((item) => item.id))].map((id) => {
  const item = cases.find((entry) => entry.id === id)
  if (!item) throw new Error(`Unknown case ${id}`)
  return item
})
const score = z.object({
  case: z.string(), model: z.string(), problems: z.array(z.string()), resultCharacters: z.number().optional(), error: z.string().optional(),
})
const baseline: Score[] = values.baseline
  ? readFileSync(values.baseline, 'utf8').trim().split('\n').map((line) => score.parse(JSON.parse(line)))
  : []
const cwd = process.env.SOLUS_DATA_DIR
if (!cwd || process.env.SOLUS_TEST_DATABASES !== '1') throw new Error('Run via bun run pull-request-read to use the isolated test host.')
mkdirSync(dirname(out), { recursive: true })
mkdirSync(out)
const rows: Score[] = []
let cost = 0
for (const item of selected) {
  for (let index = 1; index <= count; index++) {
    const meta = { case: item.id, sample: index, prompt: item.prompt, model, effort: 'low' }
    const result = await sample(item, model, cwd).then((run) => {
      cost += run.cost
      const problems = grade(item, run.calls, run.answer)
      if (run.exhausted) problems.push('Exceeded the turn limit')
      return { ...meta, ...run, problems }
    }, (error) => ({ ...meta, error: String(error), problems: [] }))
    appendFileSync(join(out, 'results.ndjson'), JSON.stringify(result) + '\n')
    rows.push(result)
    console.log(item.id, index, verdict([result]), 'error' in result ? result.error : result.problems.join(', '))
  }
}

function meanRead(scores: Score[]): string {
  const sizes = scores.flatMap((row) => row.resultCharacters ?? [])
  return sizes.length ? Math.round(sizes.reduce((total, size) => total + size, 0) / sizes.length).toLocaleString('en-US') : '—'
}

const summary = [
  `# Pull request read · ${model} · low effort`,
  '',
  '| Case | Baseline | Current | Failed / scored | Errors | Characters read, before | Now |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...selected.map(({ id }) => {
    const prior = baseline.filter((row) => row.case === id && row.model === model)
    const current = rows.filter((row) => row.case === id)
    const scored = current.filter((row) => !row.error)
    const failed = scored.filter((row) => row.problems.length)
    return `| ${id} | ${verdict(prior)} | ${verdict(current)} | ${failed.length} / ${scored.length} | ${current.length - scored.length} | ${meanRead(prior)} | ${meanRead(current)} |`
  }),
  '',
  `${rows.length} samples · SDK estimate for completed samples $${cost.toFixed(4)}`,
].join('\n')
writeFileSync(join(out, 'summary.md'), summary + '\n')
console.log(summary)
if (rows.some((row) => row.error)) process.exitCode = 1
