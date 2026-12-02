/**
 * Searches the skills.sh registry and drives the CLI (`npx skills`) to install skills
 * across the user's active agent providers. This is the opt-in path surfaced in
 * Settings → Skills; it is independent of the bundled auto-installer in installer.ts.
 *
 * The registry API works without a user API key.
 * Provider ids map to the CLI's `-a` agent values through `SKILLS_CLI_AGENTS`.
 */

import { spawn, type ChildProcess } from 'child_process'
import { chmod, lstat, mkdir, mkdtemp, readlink, rm, symlink, unlink } from 'fs/promises'
import { homedir, tmpdir } from 'os'
import { join } from 'path'
import { launchProcess } from '../cli-env'
import { memberUsers } from '../host/member-users'
import { createLogger } from '../logger'
import { captureServerEvent } from '../analytics'
import { githubTokenEnv } from './github-token-env'
import type { AgentId, RemoteSkill, SkillInstallResult } from '@solus/contracts/types'
import { z } from 'zod'
import { skillAddArgs, type SkillListResult, type SkillRemoveResult } from '@solus/contracts/skill-types'

const log = createLogger('skills', 'skills-cli.ts')

// `npx -y skills <args>`. `-y` auto-confirms the one-time package fetch.
const NPX = 'npx'
const BASE_ARGS = ['-y', 'skills']
// A skill comes from a clone of its whole repository, and some repositories are gigabytes.
const CLI_TIMEOUT_MS = 10 * 60_000
const STOP_GRACE_MS = 3_000
const CLI_OUTPUT_LIMIT = 4 * 1024 * 1024
const CLI_ERROR_LIMIT = 4 * 1024
const SEARCH_API = 'https://skills.sh/api/search'
const SEARCH_LIMIT = 20

/**
 * An organization member's global skills live in their own seat homes, where
 * their agent looks for them (docs/skills.md). The CLI reads `CLAUDE_CONFIG_DIR`
 * and `CODEX_HOME` for each agent's global folder, and keeps its own store and
 * lock file under `HOME`, so `HOME` is the member's Claude seat home: nothing of
 * one member's reaches the host's home or another member's.
 */
export interface MemberSkillHomes {
  claudeHome: string
  codexHome: string
  /** The member's Antigravity profile: the CLI writes `~/.gemini/config/skills`, so `<claudeHome>/.gemini` links here. */
  antigravityHome: string
}

function skillsEnv(member: MemberSkillHomes | undefined): NodeJS.ProcessEnv {
  // Where each member is their own user, the launch gives them their own `HOME`, and the
  // CLI's defaults under it are their agents' folders and their npm cache.
  if (!member || memberUsers()) return { DISABLE_TELEMETRY: '1' }
  return {
    DISABLE_TELEMETRY: '1',
    CLAUDE_CONFIG_DIR: member.claudeHome,
    CODEX_HOME: member.codexHome,
    HOME: member.claudeHome,
    // The npx cache stays the host's, so a member's first command does not fetch the CLI again.
    npm_config_cache: process.env.npm_config_cache ?? join(homedir(), '.npm'),
  }
}

/** Keep npm's project discovery out of the server's working directory. */
async function runGlobalSkills(args: string[], member?: MemberSkillHomes, env?: NodeJS.ProcessEnv): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'solus-skills-'))
  // Empty, and only a working folder: a member who is their own user must be able to enter it.
  if (member && memberUsers()) await chmod(cwd, 0o755)
  try {
    return await runCli(launchProcess(NPX, [...BASE_ARGS, ...args], { ...skillsEnv(member), ...env }), cwd)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

/**
 * Runs the CLI in a process group of its own. At the time limit the whole group
 * stops: `npm exec` starts the CLI, and the CLI starts `git clone`, so stopping
 * only `npm exec` leaves the clone running with no owner.
 */
function runCli(run: { file: string; args: string[]; env: NodeJS.ProcessEnv }, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    let failure: string | null = null
    let grace: ReturnType<typeof setTimeout> | undefined
    const child = spawn(run.file, run.args, { cwd, env: run.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const stop = (reason: string) => {
      if (failure) return
      failure = reason
      stopGroup(child, 'SIGTERM')
      // A process that ignores SIGTERM keeps the output open, so the call cannot end without this.
      grace = setTimeout(() => stopGroup(child, 'SIGKILL'), STOP_GRACE_MS)
    }
    const timer = setTimeout(() => stop(`The skills CLI did not finish in ${CLI_TIMEOUT_MS / 60_000} minutes, so Solus stopped it.`), CLI_TIMEOUT_MS)
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.length > CLI_OUTPUT_LIMIT) stop('The skills CLI wrote more output than Solus reads.')
    })
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-CLI_ERROR_LIMIT) })
    child.once('error', (error) => {
      // A CLI that never started has no group and may never close.
      if (child.pid !== undefined) return stop(error.message)
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      clearTimeout(grace)
      if (failure) reject(new Error(failure))
      else if (code !== 0) reject(new Error(stderr.replace(ANSI, '').trim() || `The skills CLI stopped with exit code ${code}.`))
      else resolve(stdout)
    })
  })
}

function stopGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return
  // ESRCH: the group is gone. EPERM: a member's group runs as their user; stop the child at least.
  try { process.kill(-child.pid, signal) } catch { child.kill(signal) }
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g
const skillSearchSchema = z.object({
  skills: z.array(z.object({
    id: z.string(),
    skillId: z.string(),
    name: z.string(),
    installs: z.number(),
    source: z.string(),
  })),
})
// The CLI lists a skill whose folder is gone with `path: null` and `status: "missing"`;
// it is not installed, and it must not hide the skills that are.
const installedSkillSchema = z.array(z.object({
  name: z.string().min(1),
  path: z.string().nullable(),
  agents: z.array(z.string()),
  source: z.string().nullable().optional().transform((value) => value ?? null),
})).transform((skills) => skills.flatMap(({ path, ...skill }) => path === null ? [] : [{ ...skill, path }]))

// CLI options, paths, and control characters cannot identify one global skill.
// eslint-disable-next-line no-control-regex
const removableSkillName = z.string().min(1).max(255).regex(/^[^-\s/\\][^/\\\x00-\x1f]*$/).refine((name) => name !== '.' && name !== '..')

function errorMessage(error: Parameters<typeof String>[0]): string {
  return error instanceof Error ? error.message : String(error)
}

function formatInstalls(count: number): string | undefined {
  if (!count || count <= 0) return undefined
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return String(count)
}

/**
 * Searches the registry API directly.
 * Returns [] for blank queries or no matches. Request failures reach the inline error state.
 */
export async function searchSkills(query: string): Promise<RemoteSkill[]> {
  const q = query.trim()
  if (!q) return []

  try {
    const url = new URL(SEARCH_API)
    url.searchParams.set('q', q)
    url.searchParams.set('limit', String(SEARCH_LIMIT))
    const response = await fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = skillSearchSchema.parse(await response.json())
    return data.skills
      .sort((a, b) => (b.installs || 0) - (a.installs || 0))
      .map((skill) => ({
        id: `${skill.source}@${skill.skillId}`,
        name: skill.name,
        repo: skill.source,
        installs: formatInstalls(skill.installs),
        url: `https://skills.sh/${skill.id}`,
      }))
  } catch (err) {
    log.warn('skills_search_failed', { query: q, error: errorMessage(err) })
    throw new Error('Could not search skills.sh. Try again.')
  }
}

/** A failed list must not appear as an empty installation. */
export async function listInstalledSkills(member?: MemberSkillHomes): Promise<SkillListResult> {
  try {
    const stdout = await runGlobalSkills(['list', '-g', '--json'], member)
    const skills = installedSkillSchema.parse(JSON.parse(stdout.replace(ANSI, '')))
    return { ok: true, skills, scope: member ? 'member' : 'host' }
  } catch (err) {
    log.warn('skills_list_failed', { error: errorMessage(err) })
    return { ok: false, error: 'Could not load global skills. Try again.' }
  }
}

/** Remove only a listed global skill; never accept CLI flags or path arguments. */
export async function removeSkill(name: string, member?: MemberSkillHomes): Promise<SkillRemoveResult> {
  const parsed = removableSkillName.safeParse(name)
  if (!parsed.success) return { ok: false, error: 'Invalid skill name.' }
  const installed = await listInstalledSkills(member)
  if (!installed.ok) return installed
  if (!installed.skills.some((skill) => skill.name === name)) {
    return { ok: false, error: 'This global skill is no longer installed. Refresh the list.' }
  }
  try {
    await runGlobalSkills(['remove', name, '-g', '-y'], member)
    // The CLI can report a partial failure with exit code zero. Verify the result.
    const remaining = await listInstalledSkills(member)
    if (!remaining.ok) return remaining
    if (remaining.skills.some((skill) => skill.name === name)) {
      return { ok: false, error: 'The skill could not be removed from every agent. Refresh the list and try again.' }
    }
    return { ok: true }
  } catch (err) {
    log.warn('skill_remove_failed', { skillName: name, error: errorMessage(err) })
    return { ok: false, error: 'Could not remove the global skill. Try again.' }
  }
}

/**
 * Installs `id` globally into every active provider via
 * `skills add <id> -g -y -a <agent>...`. Returns which agents it targeted.
 * A member's install copies the files into each seat rather than linking them
 * to the CLI's store, so each seat holds plain files the agent reads directly.
 */
/**
 * The CLI's agent for each provider. `antigravity-cli` installs into
 * `~/.gemini/config/skills`, where agy reads global skills
 * (docs/plans/antigravity-provider.md §7.1). The replay provider has none.
 */
const SKILLS_CLI_AGENTS = new Map<AgentId, string>([
  ['claude-code', 'claude-code'],
  ['codex', 'codex'],
  ['opencode', 'opencode'],
  ['antigravity', 'antigravity-cli'],
])

/**
 * A member's CLI runs with their Claude seat as `HOME`, so its `~/.gemini` is
 * linked to their Antigravity profile: a skill then lands where their agy reads
 * it. A real folder there is the member's and stays.
 */
async function linkMemberGemini(member: MemberSkillHomes): Promise<void> {
  const link = join(member.claudeHome, '.gemini')
  const current = await lstat(link).catch(() => null)
  if (current && !current.isSymbolicLink()) return
  if (current && await readlink(link) === member.antigravityHome) return
  if (current) await unlink(link)
  await mkdir(member.antigravityHome, { recursive: true, mode: 0o700 })
  await mkdir(member.claudeHome, { recursive: true, mode: 0o700 })
  await symlink(member.antigravityHome, link, 'dir')
}

/** `githubToken` installs from a private repository for this install only (`githubTokenEnv`). */
export async function installSkill(id: string, agentIds: AgentId[], member?: MemberSkillHomes, githubToken?: string): Promise<SkillInstallResult> {
  if (!id.trim()) return { ok: false, agents: [], error: 'No skill specified' }
  // One source and one skill, never a CLI option or a local path.
  const addArgs = skillAddArgs(id)
  if (!addArgs) return { ok: false, agents: [], error: 'Invalid skill.' }
  if (agentIds.length === 0) return { ok: false, agents: [], error: 'No active agent providers' }
  const tokenEnv = githubTokenEnv(githubToken)
  if (githubToken && !tokenEnv) return { ok: false, agents: [], error: 'That is not a GitHub token.' }

  const agents = agentIds.flatMap((agentId) => SKILLS_CLI_AGENTS.get(agentId) ?? [])
  if (agents.length === 0) return { ok: false, agents: [], error: 'No active agent providers' }
  const agentArgs = agents.flatMap((agent) => ['-a', agent])
  log.info('skill_install_started', { skillId: id, agentIds })

  try {
    // Where each member is their own user, their CLI's `~/.gemini` is already their own.
    if (member && !memberUsers() && agentIds.includes('antigravity')) await linkMemberGemini(member)
    await runGlobalSkills(['add', ...addArgs, '-g', '-y', ...(member ? ['--copy'] : []), ...agentArgs], member, tokenEnv ?? undefined)
    log.info('skill_installed', { skillId: id })
    captureServerEvent('skill_installed', {})
    return { ok: true, agents: agentIds }
  } catch (err) {
    const msg = errorMessage(err)
    log.error('skill_install_failed', { skillId: id, error: msg })
    return { ok: false, agents: agentIds, error: msg }
  }
}
