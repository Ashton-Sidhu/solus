import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { HOST_LOGIN_SEAT, type Seat } from '@solus/contracts/seats'
import type { AgentUsageLimits, AgentUsageModelGroup } from '@solus/contracts/types'
import { compareVersions } from '@solus/contracts/version'
import { antigravityVersion } from '../../../updates/antigravity-software-adapter'
import { resolveHostAntigravity, startableCommand } from '../../../cli-env'
import { resolveHomePath } from '../../../platform/paths'
import { identityFor } from '../../seats/acting-identity'
import type { TurnSeat } from '../../seats/seat-manager'
import {
  antigravityAuthOf,
  antigravityFileToken,
  antigravityEnvironment,
  antigravitySignedIn,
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

type UsageSignIn = { token: string } | { keychainProfile: string }

function usageSignInOf(owner: Seat, profile: string, auth: AntigravityAuth): UsageSignIn | null {
  const token = antigravityFileToken(profile)
  if (token) return { token }
  const usesHostKeychain = process.platform === 'darwin' && owner.kind === 'host-login'
    && auth.method === 'oauth-personal' && antigravitySignedIn(profile, auth)
  return usesHostKeychain ? { keychainProfile: profile } : null
}

export async function readAntigravityUsageLimits(seat?: TurnSeat): Promise<AgentUsageLimits | null> {
  const profile = seat?.home ?? hostAntigravityProfile()
  const auth = antigravityAuthOf(profile)
  const snapshot = { provider: 'antigravity', fiveHour: null, weekly: null, planType: null, fetchedAt: Date.now(), stale: false } as const
  if (auth.method === 'gemini-api-key' || auth.method === 'agent-platform') return { ...snapshot, usageMode: 'api' }

  const owner = seat?.seat ?? HOST_LOGIN_SEAT
  const launch = seat?.launch ?? identityFor(owner).launchOptionsSync()
  if (launch.user) return { ...snapshot, unavailableReason: 'separate_user' }
  const signIn = usageSignInOf(owner, profile, auth)
  if (!signIn) return auth.verifiedAt === undefined ? { ...snapshot, usageMode: 'signed_out' } : { ...snapshot, unavailableReason: 'sign_in_again' }

  const binary = await resolveHostAntigravity()
  if (!binary) return null
  const version = await antigravityVersion(binary)
  if (version && compareVersions(version, '1.5.22') < 0) return { ...snapshot, unavailableReason: 'update_cli' }
  const result = await queryAntigravityUsage(binary, launch.env, auth, signIn)
  if (result === 'signed_out' && 'keychainProfile' in signIn) return { ...snapshot, fetchedAt: Date.now(), unavailableReason: 'sign_in_again' }
  if (result === 'signed_out') return { ...snapshot, fetchedAt: Date.now(), usageMode: 'signed_out' }
  if (result === 'update_cli') return { ...snapshot, fetchedAt: Date.now(), unavailableReason: 'update_cli' }
  return { ...snapshot, fetchedAt: Date.now(), usageMode: 'subscription', modelGroups: result }
}

async function usageEnvironment(directory: string, base: NodeJS.ProcessEnv, auth: AntigravityAuth, signIn: UsageSignIn): Promise<NodeJS.ProcessEnv> {
  if ('keychainProfile' in signIn) {
    const env = antigravityEnvironment(base, signIn.keychainProfile, auth)
    delete env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE
    return env
  }
  const home = join(directory, 'home')
  const appData = join(home, '.gemini', 'antigravity-cli')
  await mkdir(appData, { recursive: true, mode: 0o700 })
  await copyFile(signIn.token, join(appData, 'antigravity-oauth-token'))
  const env = antigravityEnvironment(base, join(directory, 'profile'), auth)
  env.HOME = home
  env.USERPROFILE = home
  env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'
  return env
}

async function queryAntigravityUsage(binary: string, base: NodeJS.ProcessEnv, auth: AntigravityAuth, signIn: UsageSignIn): Promise<AgentUsageModelGroup[] | 'signed_out' | 'update_cli'> {
  const directory = await mkdtemp(join(tmpdir(), 'solus-agy-usage-'))
  try {
    const env = await usageEnvironment(directory, base, auth, signIn)
    env.TMPDIR = directory
    env.TMP = directory
    env.TEMP = directory
    const stdout = await new Promise<string | 'signed_out' | 'update_cli'>((resolve, reject) => {
      const command = startableCommand(binary, env)
      const child = execFile(command.file, [...command.args, 'usage', '--json'], {
        cwd: resolveHomePath(directory), env, timeout: 20_000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL', windowsHide: true,
      }, (error, output, stderr) => {
        if (error?.code === 1 && stderr.includes('Please sign in to view account usage.')) resolve('signed_out')
        else if (error && stderr.includes('unexpected argument "usage"')) resolve('update_cli')
        else if (error) reject(new Error('Antigravity could not read subscription limits.'))
        else resolve(output)
      })
      child.stdin?.end()
    })
    if (stdout === 'signed_out' || stdout === 'update_cli') return stdout
    try {
      return parseAntigravityUsage(stdout)
    } catch {
      throw new Error('Antigravity did not return subscription limits.')
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
