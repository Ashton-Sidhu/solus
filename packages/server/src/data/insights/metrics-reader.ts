import { spawn } from 'node:child_process'
import type { MetricsValue } from '@solus/contracts/observability-types'
import { launchedProcess } from '../../cli-env'
import { solusDir } from '../../platform/paths'
import { getReadOnlyMetricsDb, metricsDbPath } from './metrics-db'

const READ_TIME_LIMIT_MS = 60_000

export interface MetricsRead {
  sql: string
  params: Array<string | number>
}

export type MetricsRow = { [column: string]: MetricsValue }

export interface MetricsRows {
  columns: string[]
  rows: MetricsRow[]
}

type ReadReply = { ok: true; results: MetricsRows[] } | { ok: false; error: string }

const READ_SCRIPT = String.raw`
const { readFileSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { path, reads } = JSON.parse(readFileSync(0, 'utf8'));
const cell = (value) => value === null || typeof value === 'string' || typeof value === 'number' ? value : String(value);
let reply;
try {
  const db = new DatabaseSync(path, { readOnly: true });
  db.exec('PRAGMA query_only = 1');
  db.exec('PRAGMA busy_timeout = 2000');
  db.exec('BEGIN');
  const results = reads.map(({ sql, params }) => {
    const statement = db.prepare(sql);
    const columns = statement.columns().map((column) => column.name);
    const rows = statement.all(...params).map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, cell(value)])));
    return { columns, rows };
  });
  reply = { ok: true, results };
} catch (error) {
  reply = { ok: false, error: error instanceof Error ? error.message : String(error) };
}
process.stdout.write(JSON.stringify(reply));
`

export async function readMetrics(
  reads: MetricsRead[],
  stopSignal?: AbortSignal,
  timeLimitMs = READ_TIME_LIMIT_MS,
): Promise<MetricsRows[]> {
  getReadOnlyMetricsDb()
  const output = await runReadProcess(JSON.stringify({ path: metricsDbPath(), reads }), timeLimitMs, stopSignal)
  const reply: ReadReply = JSON.parse(output)
  if (!reply.ok) throw new Error(reply.error)
  return reply.results
}

function runReadProcess(input: string, timeLimitMs: number, stopSignal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    stopSignal?.throwIfAborted()
    const env = { ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1', SystemRoot: process.env.SystemRoot }
    const run = launchedProcess({ env }, process.execPath, ['-e', READ_SCRIPT])
    const child = spawn(run.file, run.args, {
      cwd: solusDir(),
      env: run.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const output: Buffer[] = []
    const errors: Buffer[] = []
    let isOverLimit = false
    const stop = () => { child.kill('SIGKILL') }
    const limit = setTimeout(() => {
      isOverLimit = true
      stop()
    }, timeLimitMs)
    process.once('exit', stop)
    stopSignal?.addEventListener('abort', stop, { once: true })
    const settle = () => {
      clearTimeout(limit)
      process.off('exit', stop)
      stopSignal?.removeEventListener('abort', stop)
    }
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk))
    child.stdin.on('error', () => {})
    child.once('error', (error) => {
      settle()
      reject(error)
    })
    child.once('close', (code, signal) => {
      settle()
      if (stopSignal?.aborted) reject(new Error('The query was stopped.'))
      else if (isOverLimit) reject(new Error(`This query ran for more than ${Math.round(timeLimitMs / 1000)} seconds, so Solus stopped it. Use a shorter time range or a narrower question.`))
      else if (code === 0) resolve(Buffer.concat(output).toString('utf8'))
      else reject(new Error(`The metrics read stopped (${signal ?? `exit ${code}`}). ${Buffer.concat(errors).toString('utf8').trim().split('\n').pop() ?? ''}`.trim()))
    })
    child.stdin.end(input)
  })
}
