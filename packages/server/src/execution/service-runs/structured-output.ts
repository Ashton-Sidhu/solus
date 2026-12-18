import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { fromJsonSchema } from '@modelcontextprotocol/client'
import { AjvJsonSchemaValidator, addFormats, type Ajv } from '@modelcontextprotocol/client/validators/ajv'
import type { RunOutputJsonSchema } from '@solus/contracts/run-output-schema'
import { RUN_STRUCTURED_MAX, type RunResult } from '@solus/contracts/service-runs'

type StructuredOutput =
  | { ok: true; value: NonNullable<RunResult['structured']> }
  | { ok: false; code: OutputFailureCode; detail: string }

export type OutputFailureCode = 'output_not_valid' | 'output_check_timed_out' | 'output_check_failed'

const ISSUES_SHOWN = 5
export const OUTPUT_CHECK_TIMEOUT_MS = 5_000
const MAX_RUNNING_CHECKS = 2
const require = createRequire(import.meta.url)

const refused = (detail: string): StructuredOutput => ({ ok: false, code: 'output_not_valid', detail })

type AjvEngine = InstanceType<typeof Ajv>
type EngineClass = new (options: { strict: boolean; validateFormats: boolean; validateSchema: boolean; allErrors: boolean }) => AjvEngine

const defaultEngine: { constructor: EngineClass } = Reflect.get(new AjvJsonSchemaValidator(), 'ajv')

function firstErrorValidator(): AjvJsonSchemaValidator {
  const engine = new defaultEngine.constructor({ strict: false, validateFormats: true, validateSchema: false, allErrors: false })
  addFormats(engine)
  return new AjvJsonSchemaValidator(engine)
}

export function outputSchemaError(schema: RunOutputJsonSchema): string | null {
  try {
    fromJsonSchema(schema, firstErrorValidator())
    return null
  } catch (error) {
    return `\`output.schema\` is not a valid JSON Schema: ${error instanceof Error ? error.message : String(error)}`
  }
}

const checkWorkerSource = `
  const { parentPort, workerData } = require('node:worker_threads')
  const ajv = require(workerData.ajvPath)
  const formats = require(workerData.formatsPath)
  const Engine = ajv.default || ajv
  const engine = new Engine({ strict: false, validateFormats: true, validateSchema: false, allErrors: false })
  ;(formats.default || formats)(engine)
  const validate = engine.compile(workerData.schema)
  const fits = validate(JSON.parse(workerData.text))
  parentPort.postMessage(fits ? [] : (validate.errors || []).slice(0, workerData.shown).map((issue) => (issue.instancePath || '/') + ' ' + issue.message))
`

type CheckAnswer = { kind: 'issues'; issues: string[] } | { kind: 'timed_out' } | { kind: 'failed' }

let runningChecks = 0
const waitingChecks: (() => void)[] = []

async function checkInWorker(schema: RunOutputJsonSchema, text: string): Promise<CheckAnswer> {
  if (runningChecks >= MAX_RUNNING_CHECKS) await new Promise<void>((resolve) => waitingChecks.push(resolve))
  else runningChecks += 1
  try {
    return await runCheck(schema, text)
  } finally {
    const next = waitingChecks.shift()
    if (next) next()
    else runningChecks -= 1
  }
}

async function runCheck(schema: RunOutputJsonSchema, text: string): Promise<CheckAnswer> {
  let worker: Worker
  try {
    worker = new Worker(checkWorkerSource, {
      eval: true,
      workerData: { ajvPath: require.resolve('ajv'), formatsPath: require.resolve('ajv-formats'), schema, text, shown: ISSUES_SHOWN },
    })
  } catch {
    return { kind: 'failed' }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<CheckAnswer>((resolve) => {
      worker.once('message', (issues: string[]) => resolve({ kind: 'issues', issues }))
      worker.once('error', () => resolve({ kind: 'failed' }))
      worker.once('exit', () => resolve({ kind: 'failed' }))
      timer = setTimeout(() => resolve({ kind: 'timed_out' }), OUTPUT_CHECK_TIMEOUT_MS)
    })
  } finally {
    clearTimeout(timer)
    void worker.terminate().catch(() => {})
  }
}

export async function structuredOutput(schema: RunOutputJsonSchema, reply: string): Promise<StructuredOutput> {
  const text = reply.trim()
  if (!text) return refused('The agent gave no object.')
  if (text.length > RUN_STRUCTURED_MAX) return refused(`The object of the agent has more than ${RUN_STRUCTURED_MAX} characters.`)
  let value: RunResult['structured']
  try {
    value = JSON.parse(text)
  } catch {
    return refused('The last reply of the agent is not a JSON object.')
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refused('The last reply of the agent is not a JSON object.')
  const checked = await checkInWorker(schema, text)
  if (checked.kind === 'timed_out') {
    return { ok: false, code: 'output_check_timed_out', detail: `Solus could not check the object with \`output.schema\` in ${OUTPUT_CHECK_TIMEOUT_MS / 1_000} seconds. Make the schema simpler.` }
  }
  if (checked.kind === 'failed') return { ok: false, code: 'output_check_failed', detail: 'Solus could not start the check of the object with `output.schema` on this host.' }
  if (checked.issues.length > 0) return refused(`The object does not fit \`output.schema\`: ${checked.issues.join('; ')}`)
  return { ok: true, value }
}
