import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SeatProvider } from '@solus/contracts/seats'
import { launchProcess, type LaunchedProcess } from '../../cli-env'
import { memberUsers } from '../../host/member-users'
import { antigravitySignedIn, hostAntigravityProfile } from '../agents/acp/antigravity-auth'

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
    return existsSync(join(codexHome, 'auth.json'))
  }
  if (provider === 'antigravity') {
    return antigravitySignedIn(home ?? hostAntigravityProfile())
  }
  return probe(launchProcess('claude', ['auth', 'status'], seatEnv(provider, home)))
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
