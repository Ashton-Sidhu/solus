import { createHash, randomInt } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import { z } from 'zod'
import { cases, type Case } from './cases'
import { extract, grade, verdict } from './grade'
import { preview } from './preview'
import { collect, loadPlan, prepare } from './solus'
import { gallery } from './gallery'

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    solus: { type: 'boolean' },
    collect: { type: 'boolean' },
    provider: { type: 'string' },
    model: { type: 'string', multiple: true },
    skill: { type: 'string' },
    case: { type: 'string', multiple: true },
    samples: { type: 'string' },
    reasoning: { type: 'string' },
    baseline: { type: 'string' },
  },
})
if (!values.out) throw new Error('Use --out <new directory> [--case <id>] [--model <id>]')
const out = values.out
if (values.collect && Object.keys(values).some((key) => key !== 'out' && key !== 'collect'))
  throw new Error('Use --collect with --out alone')
if (values.provider && !values.solus) throw new Error('--provider requires --solus')
if (values.solus && (values.model?.length ?? 0) > 1) throw new Error('Use one provider and model per Solus run')
const plan = values.collect ? loadPlan(out) : undefined
const samples =
  plan?.samples ??
  z.coerce
    .number()
    .int()
    .positive()
    .parse(values.samples ?? (values.solus ? 1 : 3))
const ids = plan?.cases.map((item) => item.id) ?? values.case ?? cases.map((entry) => entry.id)
const selected = [...new Set(ids)].map((id) => {
  const entry = cases.find((item) => item.id === id)
  if (!entry) throw new Error(`Unknown case ${id}`)
  return entry
})
const skillPath =
  plan?.skill ??
  values.skill ??
  join(import.meta.dir, '../../resources/plugins/solus/skills/visual-artifacts/SKILL.md')
const skill = readFileSync(skillPath, 'utf8')
  .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
  .trim()
if (!skill) throw new Error('Empty skill')
const instructions = [
  skill,
  'Tools are unavailable for this exercise. Give your final answer. For a visual, supply one complete self-contained page in an html code fence. External requests are disabled.',
].join('\n\n')
const skillHash = createHash('sha256').update(skill).digest('hex')
if (plan && plan.skillHash !== skillHash) throw new Error('The skill changed while sessions were running')
const native = plan ? collect(out, plan) : undefined
const models = native ? [native.model] : [...new Set(values.model ?? ['gpt-5-mini'])]
const reasoning = native?.reasoning ?? values.reasoning ?? 'low'
const usage = z.object({
  input_tokens: z.number(),
  output_tokens: z.number(),
  total_tokens: z.number(),
  cost_usd: z.number().optional(),
})
const responseSchema = z.object({
  status: z.literal('completed').optional(),
  output: z.array(
    z.object({
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
    }),
  ),
  usage: usage.optional(),
})
const rowSchema = z.object({
  case: z.string(),
  prompt: z.string(),
  model: z.string(),
  reasoning: z.string(),
  sample: z.number().int().positive(),
  provider: z.string().optional(),
  sessionId: z.string().optional(),
  exchangeId: z.string().optional(),
  skillHash: z.string(),
  answer: z.string(),
  usage: usage.optional(),
  problems: z.array(z.string()),
})
type Row = z.infer<typeof rowSchema>
const baselinePath = plan?.baseline ?? values.baseline
const baseline = baselinePath
  ? readFileSync(baselinePath, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => rowSchema.parse(JSON.parse(line)))
  : undefined

if (values.solus) {
  if (baseline) {
    for (const entry of selected)
      for (let sample = 1; sample <= samples; sample++) {
        const matches = baseline.filter(
          (row) =>
            row.case === entry.id &&
            row.prompt === entry.prompt &&
            row.sample === sample &&
            row.provider &&
            (!values.provider || row.provider === values.provider) &&
            (!values.model || row.model === values.model[0]) &&
            (!values.reasoning || row.reasoning === values.reasoning),
        )
        if (matches.length !== 1) throw new Error(`Missing matching Solus baseline for ${entry.id} / ${sample}`)
      }
  }
  mkdirSync(dirname(out), { recursive: true })
  prepare(out, {
    skill: resolve(skillPath),
    skillHash,
    provider: values.provider,
    model: values.model?.[0],
    reasoning: values.reasoning,
    baseline: baselinePath && resolve(baselinePath),
    samples,
    cases: selected.map(({ id, prompt }) => ({ id, prompt })),
  })
  process.exit(0)
}

const trials = models.flatMap((model) =>
  selected.flatMap((entry) =>
    Array.from({ length: samples }, (_, index) => {
      const sample = index + 1
      const matches = baseline?.filter(
        (row) =>
          row.model === model &&
          row.provider === native?.provider &&
          row.case === entry.id &&
          row.sample === sample &&
          row.reasoning === reasoning &&
          row.prompt === entry.prompt,
      )
      if (matches && matches.length !== 1)
        throw new Error(`Expected one matching baseline for ${entry.id} / ${model} / ${sample}`)
      return { model, entry, sample, previous: matches?.[0] }
    }),
  ),
)

const base = process.env.OPENAI_BASE_URL?.replace(/\/+$/, '') ?? 'https://api.openai.com/v1'
const key = process.env.OPENAI_API_KEY
if (!native && !key) throw new Error('Set OPENAI_API_KEY in the environment or repository .env')
async function generate(model: string, entry: Case) {
  const response = await fetch(`${base}/responses`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      instructions,
      input: entry.prompt,
      reasoning: { effort: reasoning },
      store: false,
    }),
    signal: AbortSignal.timeout(180_000),
  })
  if (!response.ok) throw new Error(`${model} / ${entry.id} — HTTP ${response.status}`)
  const data = responseSchema.parse(await response.json())
  const answer = data.output
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === 'output_text')
    .map((part) => part.text)
    .join('\n')
  if (!answer.trim()) throw new Error(`${model} / ${entry.id} returned no text`)
  return { answer, usage: data.usage }
}

mkdirSync(dirname(out), { recursive: true })
if (!native) mkdirSync(out)
const reviewDir = join(out, 'review')
mkdirSync(reviewDir)
const rows: Row[] = []
const regraded: Row[] = []
const review = []
const answerKey = []
const browser = await chromium.launch({ chromiumSandbox: true })
try {
  for (const { model, entry, sample, previous } of trials) {
    const id = rows.length + 1
    console.log(`${id}/${trials.length} ${entry.id} · ${model} · ${sample}`)
    const generated = native ? native.results[id - 1] : await generate(model, entry)
    const name = `${entry.id}.${encodeURIComponent(model)}.${sample}.txt`
    writeFileSync(join(out, name), generated.answer)
    const fresh = previous && randomInt(2) ? 'B' : 'A'
    const choices = []
    for (const label of previous ? ['A', 'B'] : ['A']) {
      const answer = label === fresh ? generated.answer : (previous?.answer ?? '')
      const views = await preview(browser, extract(answer), reviewDir, `${id}-${label}`)
      const problems = grade(entry, answer, views)
      choices.push({ label, screenshots: views.map((view) => view.name), answer })
      if (previous && label !== fresh) {
        regraded.push({ ...previous, problems })
      } else {
        const row = rowSchema.parse({
          case: entry.id,
          prompt: entry.prompt,
          model,
          reasoning,
          sample,
          skillHash,
          ...generated,
          problems,
        })
        rows.push(row)
        appendFileSync(join(out, 'results.ndjson'), JSON.stringify(row) + '\n')
      }
    }
    review.push({
      id,
      case: entry.id,
      prompt: entry.prompt,
      expected: entry.expected,
      rubric: entry.rubric,
      choices,
    })
    answerKey.push({ id, case: entry.id, model, sample, candidate: fresh })
  }
} finally {
  await browser.close()
}

writeFileSync(join(reviewDir, 'review.json'), JSON.stringify(review, null, 2))
writeFileSync(join(reviewDir, 'gallery.html'), gallery(review))
writeFileSync(join(out, 'answer-key.json'), JSON.stringify(answerKey, null, 2))
const summary = [
  '# Visual artifacts',
  '',
  `Skill SHA-256 ${skillHash} · reasoning ${reasoning} · ${native?.provider ?? 'Responses API'}`,
  '',
  '| Model | Case | Failed samples | Result | Baseline |',
  '| --- | --- | ---: | --- | --- |',
]
for (const model of models) {
  for (const entry of selected) {
    const group = rows.filter((row) => row.model === model && row.case === entry.id)
    const old = regraded.filter((row) => row.model === model && row.case === entry.id)
    summary.push(
      `| ${model} | ${entry.id} | ${group.filter((r) => r.problems.length).length}/${group.length} | ${verdict(group)} | ${old.length ? verdict(old) : '—'} |`,
    )
  }
}
const tokens = rows.reduce((sum, row) => sum + (row.usage?.total_tokens ?? 0), 0)
const usd = rows.reduce((sum, row) => sum + (row.usage?.cost_usd ?? 0), 0)
summary.push(
  '',
  native
    ? `${rows.length} Solus sessions · usage is recorded in each child session`
    : `${rows.length} requests · ${tokens} reported tokens · ${rows.every((r) => r.usage?.cost_usd !== undefined) ? '$' + usd.toFixed(4) : 'USD cost unavailable from provider'}`,
  '',
  'Only rendering and response format are scored automatically. Review accuracy and design in review/gallery.html before opening answer-key.json.',
  '',
  '## Problems',
  '',
)
for (const row of rows) {
  for (const problem of row.problems) summary.push(`- ${row.model} / ${row.case} / ${row.sample} — ${problem}`)
}
writeFileSync(join(out, 'summary.md'), summary.join('\n') + '\n')
