import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SeatProvider } from '@solus/contracts/seats'
import { z } from 'zod'
import { launchProcess, type LaunchedProcess } from '../../cli-env'
import { createLogger } from '../../logger'
import { memberUsers } from '../../host/member-users'
import { antigravitySignedIn, hostAntigravityProfile } from '../agents/acp/antigravity-auth'

const log = createLogger('main', 'seat-login')

export function seatEnv(provider: SeatProvider, home: string | null): NodeJS.ProcessEnv {
  if (home === null || memberUsers()) return {}
  return { [SEAT_HOME_VARIABLES[provider]]: home }
}

const SEAT_HOME_VARIABLES = {
  'claude-code': 'CLAUDE_CONFIG_DIR',
  codex: 'CODEX_HOME',
  antigravity: 'GEMINI_HOME',
} as const satisfies Record<SeatProvider, string>

export type LoginProbe = (run: LaunchedProcess) => Promise<boolean>

export async function providerLoginConnected(
  provider: SeatProvider,
  home: string | null,
  probe: LoginProbe = probeSucceeds,
): Promise<boolean> {
  if (provider === 'codex') {
    const codexHome = home ?? hostCodexHome()
    if (existsSync(join(codexHome, 'auth.json'))) return true
    if (home !== null) return false
    return probe(launchProcess('codex', ['login', 'status']))
  }
  if (provider === 'antigravity') {
    return antigravitySignedIn(home ?? hostAntigravityProfile())
  }
  return probe(launchProcess('claude', ['auth', 'status'], seatEnv(provider, home)))
}

export interface ClaudeLoginFacts {
  loggedIn: boolean
  email?: string
  loginEndsAt?: number
}

export type ReadClaudeLogin = (home: string | null) => Promise<ClaudeLoginFacts | null>

const claudeStatusSchema = z.object({
  loggedIn: z.boolean(),
  email: z.string().min(1).nullish(),
  loginExpiresAt: z.string().nullish(),
}).loose()

export function parseClaudeLoginFacts(stdout: string): ClaudeLoginFacts | null {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return null
  }
  const parsed = claudeStatusSchema.safeParse(value)
  if (!parsed.success) return null
  const facts: ClaudeLoginFacts = { loggedIn: parsed.data.loggedIn }
  if (parsed.data.email) facts.email = parsed.data.email
  const endsAt = parsed.data.loginExpiresAt ? Date.parse(parsed.data.loginExpiresAt) : Number.NaN
  if (Number.isFinite(endsAt)) facts.loginEndsAt = endsAt
  return facts
}

export function readClaudeLogin(home: string | null): Promise<ClaudeLoginFacts | null> {
  const run = launchProcess('claude', ['auth', 'status', '--json'], seatEnv('claude-code', home))
  return new Promise((resolve) => {
    const startedAt = Date.now()
    execFile(run.file, run.args, { env: run.env, timeout: 5_000, maxBuffer: 64 * 1024 }, (error, stdout, stderr) => {
      const facts = parseClaudeLoginFacts(String(stdout))
      if (!facts) {
        log.warn('claude_login_status_unread', {
          seat: home ? 'member' : 'host-login',
          reason: !error ? 'unparsed' : error.killed ? 'timeout' : 'exit',
          code: error?.code ?? null,
          elapsedMs: Date.now() - startedAt,
          stderr: String(stderr).trim().slice(-300),
        })
      }
      resolve(facts ?? (error ? null : { loggedIn: true }))
    })
  })
}

export function hostClaudeDir(): string {
  return join(homedir(), '.claude')
}

export function hostCodexHome(): string {
  return process.env.CODEX_HOME?.trim() || join(homedir(), '.codex')
}

function probeSucceeds(run: LaunchedProcess): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(run.file, run.args, { env: run.env, timeout: 5_000 }, (error) => resolve(!error))
  })
}
