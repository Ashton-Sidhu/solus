import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { HOST_LOGIN_SEAT } from '@solus/contracts/seats'
import type { AgentUsageLimits, AgentUsageModelGroup } from '@solus/contracts/types'
import { compareVersions } from '@solus/contracts/version'
import { agentExecutables } from '../../../cli-env'
import { resolveHomePath } from '../../../platform/paths'
import { identityFor } from '../../seats/acting-identity'
import type { TurnSeat } from '../../seats/seat-manager'
import {
  ANTIGRAVITY_APP_DATA_DIR,
  ANTIGRAVITY_TOKEN_FILE,
  antigravityAuthOf,
  antigravityEnvironment,
  hostAntigravityProfile,
  type AntigravityAuth,
} from './antigravity-auth'

const report = z.object({
  status: z.literal('SUCCESS'),
  command: z.object({
    name: z.literal('usage'),
    data: z.object({
      groups: z.array(z.object({
        name: z.string().trim().min(1),
        buckets: z.array(z.object({
          id: z.string().min(1),
          window: z.string(),
          remaining_fraction: z.number().min(0).max(1),
          reset_time: z.string().optional(),
        })),
      })),
    }),
  }),
})

export function parseAntigravityUsage(stdout: string): AgentUsageModelGroup[] {
  const groups = new Map<string, AgentUsageModelGroup>()
  for (const source of report.parse(JSON.parse(stdout)).command.data.groups) {
    for (const bucket of source.buckets) {
      if (bucket.window !== '5h' && bucket.window !== 'weekly') continue
      const id = bucket.id.replace(/-(5h|weekly)$/, '')
      const label = id === 'gemini' ? 'Gemini' : id === '3p' ? 'Claude & GPT' : source.name
      const group = groups.get(id) ?? { id, label, fiveHour: null, weekly: null }
      const reset = Date.parse(bucket.reset_time ?? '')
      const window = {
        usedPercent: (1 - bucket.remaining_fraction) * 100,
        // A full bucket can report an epoch or a reset that moves on each read.
        resetsAt: bucket.remaining_fraction < 1 && reset > 0 ? reset : null,
        resetsLabel: null,
      }
      if (bucket.window === '5h') group.fiveHour = window
      else group.weekly = window
      groups.set(id, group)
    }
  }
  if (!groups.size) throw new Error('Antigravity reported no subscription windows.')
  return [...groups.values()]
}

/** Read quota only for a host login that uses the OS keyring. */
export async function readAntigravityUsageLimits(seat?: TurnSeat): Promise<AgentUsageLimits | null> {
  // The CLI and ACP have separate file stores. A member must never read the host keyring.
  if (seat?.seat.kind === 'user') return null
  const profile = seat?.home ?? hostAntigravityProfile()
  const auth = antigravityAuthOf(profile)
  const snapshot = { provider: 'antigravity', fiveHour: null, weekly: null, planType: null, fetchedAt: Date.now(), stale: false } as const
  if (auth.method === 'gemini-api-key' || auth.method === 'agent-platform') return { ...snapshot, usageMode: 'api' }

  // Use the managed release so we know the CLI supports the usage subcommand.
  const binary = agentExecutables.agy.binary
  const version = agentExecutables.agy.selection?.version
  if (!binary || !version || compareVersions(version, '1.5.22') < 0 || auth.method !== 'oauth-personal') return null
  const hasFileLogin = existsSync(join(profile, ANTIGRAVITY_TOKEN_FILE))
    || existsSync(join(profile, ANTIGRAVITY_APP_DATA_DIR, 'antigravity-oauth-token'))
  const base = seat?.launch?.env ?? identityFor(HOST_LOGIN_SEAT).launchOptionsSync().env
  if (hasFileLogin || base.AGY_CLI_FORCE_FILE_TOKEN_STORAGE) return null
  if (auth.verifiedAt === undefined) return { ...snapshot, usageMode: 'signed_out' }

  const modelGroups = await queryAntigravityUsage(binary, base, auth)
  return modelGroups
    ? { ...snapshot, fetchedAt: Date.now(), usageMode: 'subscription', modelGroups }
    : { ...snapshot, fetchedAt: Date.now(), usageMode: 'signed_out' }
}

async function queryAntigravityUsage(binary: string, base: NodeJS.ProcessEnv, auth: AntigravityAuth): Promise<AgentUsageModelGroup[] | null> {
  const directory = await mkdtemp(join(tmpdir(), 'solus-agy-usage-'))
  try {
    // Give the usage command no file login or workspace config. Its only
    // sign-in source is the host user's keyring.
    const env = antigravityEnvironment(base, join(directory, 'profile'), auth)
    delete env.SSH_CONNECTION
    delete env.SSH_CLIENT
    delete env.SSH_TTY
    env.TMPDIR = directory
    env.TMP = directory
    env.TEMP = directory
    const stdout = await new Promise<string | null>((resolve, reject) => {
      const child = execFile(binary, ['usage', '--json'], {
        cwd: resolveHomePath(directory), env, timeout: 20_000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL', windowsHide: true,
      }, (error, output, stderr) => {
        if (error?.code === 1 && stderr.includes('Please sign in to view account usage.')) resolve(null)
        else if (error) reject(new Error('Antigravity could not read subscription limits.'))
        else resolve(output)
      })
      child.stdin?.end()
    })
    if (stdout === null) return null
    try {
      return parseAntigravityUsage(stdout)
    } catch {
      throw new Error('Antigravity did not return subscription limits.')
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
