import { parseExchangeTags } from '@solus/contracts/session-exchange'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { cases } from './cases'

const planSchema = z.object({
  skill: z.string(),
  skillHash: z.string(),
  baseline: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoning: z.string().optional(),
  samples: z.number().int().positive(),
  cases: z.array(z.object({ id: z.string(), prompt: z.string() })).nonempty(),
})
type Plan = z.infer<typeof planSchema>
const batchSize = 4

export function loadPlan(out: string) {
  const plan = planSchema.parse(JSON.parse(readFileSync(join(out, 'plan.json'), 'utf8')))
  for (const item of plan.cases) {
    if (!cases.some((entry) => entry.id === item.id && entry.prompt === item.prompt))
      throw new Error(`Case changed since launch: ${item.id}`)
  }
  return plan
}

export function prepare(out: string, plan: Plan) {
  mkdirSync(out)
  writeFileSync(join(out, 'plan.json'), JSON.stringify(plan, null, 2))
  const sessions = plan.cases.flatMap(({ id, prompt }) =>
    Array.from({ length: plan.samples }, (_, i) => {
      const cwd = resolve(out, 'samples', `${id}.${i + 1}`)
      mkdirSync(cwd, { recursive: true })
      return {
        cwd,
        title: id.replaceAll('-', ' '),
        agent_provider: plan.provider,
        model_id: plan.model,
        reasoning_effort: plan.reasoning,
        prompt: [
          `Use the visual-artifacts skill at ${plan.skill} for the following request. Read that file directly. Work only on this request. Do not inspect other samples, evaluation files or previous answers.`,
          'Deliver your final answer in your working directory. For a visual, write a complete self-contained answer.html with inline assets. Use render_artifact with preview: true on that file, inspect it, fix issues and preview again as needed. For a text answer write answer.txt instead. Leave exactly one answer file. Do not save a separate work. Report the filename and any checks you performed.',
          prompt,
        ].join('\n\n'),
      }
    }),
  )
  for (let index = 0; index < sessions.length; index += batchSize) {
    const batch = { request_id: randomUUID(), wait_seconds: 0, sessions: sessions.slice(index, index + batchSize) }
    const file = resolve(out, `batch-${1 + index / batchSize}.json`)
    writeFileSync(file, JSON.stringify(batch, null, 2))
    console.log(file)
  }
}

export function parseLaunch(text: string, count: number) {
  const tags = parseExchangeTags(text)
  return Array.from({ length: count }, (_, item) => {
    const tag = tags.find((value) => value.item === item)
    const line = text.split('\n').find((line) => line.startsWith(`${item + 1}. Session `))
    const match = line?.match(/ ([^/\s]+)\/(\S+) \(reasoning: ([^)]+)\)/)
    if (!tag?.messageId || !tag.sessionId || !match || match[1] !== tag.provider)
      throw new Error(`Missing or incomplete Solus launch receipt for item ${item + 1}`)
    return {
      sessionId: tag.sessionId,
      exchangeId: tag.messageId,
      provider: match[1],
      model: match[2],
      reasoning: match[3],
    }
  })
}

export function collect(out: string, plan: Plan) {
  const total = plan.samples * plan.cases.length
  const launches = Array.from({ length: Math.ceil(total / batchSize) }, (_, i) => {
    const file = join(out, `batch-${i + 1}.txt`)
    return parseLaunch(readFileSync(file, 'utf8'), Math.min(batchSize, total - i * batchSize))
  }).flat()
  if (new Set(launches.map((item) => item.sessionId)).size !== total) throw new Error('Duplicate child session')
  const first = launches[0]
  if (
    launches.some(
      (item) =>
        item.model !== first.model || item.provider !== first.provider || item.reasoning !== first.reasoning,
    )
  )
    throw new Error('Provider, model or reasoning changed between samples. Cannot combine runs.')
  if (
    (plan.model && plan.model !== first.model) ||
    (plan.provider && plan.provider !== first.provider) ||
    (plan.reasoning && plan.reasoning !== first.reasoning)
  )
    throw new Error('Solus used different settings from the request')
  const answers = plan.cases.flatMap(({ id }) =>
    Array.from({ length: plan.samples }, (_, i) => {
      const dir = join(out, 'samples', `${id}.${i + 1}`)
      const files = ['answer.html', 'answer.txt'].filter((name) => existsSync(join(dir, name)))
      if (files.length !== 1) throw new Error(`Expected exactly one answer in ${dir}`)
      const path = join(dir, files[0])
      if (!lstatSync(path).isFile()) throw new Error(`Invalid answer file ${path}`)
      const body = readFileSync(path, 'utf8').trim()
      if (!body) throw new Error(`Empty answer in ${dir}`)
      return files[0] === 'answer.html' ? '```html\n' + body + '\n```' : body
    }),
  )
  return {
    ...first,
    results: launches.map((launch, i) => ({
      answer: answers[i],
      sessionId: launch.sessionId,
      exchangeId: launch.exchangeId,
      provider: launch.provider,
    })),
  }
}
