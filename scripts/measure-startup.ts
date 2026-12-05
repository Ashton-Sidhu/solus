#!/usr/bin/env bun
import { spawn } from 'child_process'
import { mkdirSync, rmSync } from 'fs'
import { join, resolve } from 'path'
import { tmpdir } from 'os'

const PHASES = [
  'main.evaluated',
  'app.ready',
  'window.created',
  'renderer.domReady',
  'renderer.didFinishLoad',
  'solus.boot.start',
  'solus.boot.connection',
  'solus.boot.transport',
  'solus.boot.modules',
  'solus.boot.mounted',
  'renderer.ready',
  'core.booted',
  'solus.boot.transcript.requested',
  'solus.boot.transcript.received',
  'solus.boot.transcript.applied',
  'solus.boot.transcript.painted',
] as const
type Phase = (typeof PHASES)[number]

const OFF_CRITICAL_PATH: ReadonlySet<string> = new Set(['core.booted', 'solus.boot.transcript.requested', 'solus.boot.transcript.received', 'solus.boot.transcript.applied', 'solus.boot.transcript.painted'])

const TERMINAL_PHASE: Phase = process.argv.includes('--transcript')
  ? 'solus.boot.transcript.painted' : 'renderer.ready'
const MARK_DRAIN_MS = 400
const RUN_TIMEOUT_MS = 60_000
const BENCH_PORT = 43117

interface RunResult {
  phases: Partial<Record<Phase, number>>
  total: number
}

interface BenchOptions {
  runs: number
  appPath: string
  label: string
  keepData: boolean
}

function parseArgs(): BenchOptions {
  const argv = process.argv.slice(2)
  const read = (flag: string): string | undefined => {
    const i = argv.indexOf(flag)
    return i === -1 ? undefined : argv[i + 1]
  }
  return {
    runs: Number(read('--runs') ?? 7),
    appPath: resolve(read('--app') ?? 'release/mac-arm64/Solus.app'),
    label: read('--label') ?? 'run',
    keepData: !argv.includes('--fresh-data'),
  }
}

async function measureOnce(binary: string, dataDir: string): Promise<RunResult> {
  const spawnedAt = Date.now()
  const child = spawn(binary, [`--user-data-dir=${join(dataDir, 'userData')}`], {
    env: {
      ...process.env,
      SOLUS_STARTUP_TRACE: '1',
      SOLUS_DATA_DIR: dataDir,
      // A test host never writes the developer's keychain.
      SOLUS_SECRET_STORE: 'file',
      SOLUS_PORT: String(BENCH_PORT),
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  })

  const phases: Partial<Record<Phase, number>> = {}
  let settle: (value: RunResult) => void
  let fail: (error: Error) => void
  const done = new Promise<RunResult>((res, rej) => {
    settle = res
    fail = rej
  })

  const timer = setTimeout(() => fail(new Error(`run timed out before ${TERMINAL_PHASE} (transcript mode requires a restored nonempty session in the isolated profile)`)), RUN_TIMEOUT_MS)

  let pending = ''
  child.stdout.on('data', (chunk: Buffer) => {
    pending += chunk.toString()
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith('SOLUS_STARTUP ')) continue
      const [, phase, epoch] = line.split(' ')
      phases[phase as Phase] = Number(epoch) - spawnedAt
      if (phase === TERMINAL_PHASE) {
        const total = Number(epoch) - spawnedAt
        clearTimeout(timer)
        setTimeout(() => settle({ phases, total }), MARK_DRAIN_MS)
      }
    }
  })
  child.on('exit', (code) => {
    clearTimeout(timer)
    fail(new Error(`app exited (code ${code}) before the window was shown`))
  })

  try {
    return await done
  } finally {
    child.kill('SIGTERM')
    await new Promise<void>((res) => {
      const kill = setTimeout(() => {
        child.kill('SIGKILL')
        res()
      }, 5_000)
      child.on('exit', () => {
        clearTimeout(kill)
        res()
      })
    })
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function ms(value: number): string {
  return `${value.toFixed(0)} ms`
}

async function main(): Promise<void> {
  const { runs, appPath, label, keepData } = parseArgs()
  const binary = join(appPath, 'Contents/MacOS/Solus')
  const dataDir = join(tmpdir(), 'solus-startup-bench')
  if (!keepData) rmSync(dataDir, { recursive: true, force: true })
  mkdirSync(join(dataDir, 'userData'), { recursive: true })

  process.stdout.write(`measuring ${appPath}\n`)
  process.stdout.write(`data dir  ${dataDir}\n\n`)

  const results: RunResult[] = []
  for (let run = 0; run <= runs; run++) {
    const result = await measureOnce(binary, dataDir)
    const tag = run === 0 ? 'warmup' : `run ${run}`
    process.stdout.write(`${tag.padEnd(7)} ${ms(result.total)}\n`)
    if (run > 0) results.push(result)
  }

  process.stdout.write(`\n=== ${label} (median of ${results.length}) ===\n`)
  let previous = 0
  for (const phase of PHASES) {
    const samples = results.map((r) => r.phases[phase]).filter((v): v is number => v !== undefined)
    if (samples.length === 0) continue
    const at = median(samples)
    const offPath = OFF_CRITICAL_PATH.has(phase)
    const delta = offPath ? '' : `  (+${ms(at - previous)})`
    if (!offPath) previous = at
    process.stdout.write(`${phase.padEnd(24)} ${ms(at).padStart(9)}${delta}\n`)
  }
  const totals = results.map((r) => r.total)
  process.stdout.write(
    `\nspawn -> ${TERMINAL_PHASE}    ${ms(median(totals)).padStart(9)}` +
      `   (min ${ms(Math.min(...totals))}, max ${ms(Math.max(...totals))})\n`,
  )
}

void main()
