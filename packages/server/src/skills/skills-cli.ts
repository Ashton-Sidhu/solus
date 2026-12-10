
import { spawn, type ChildProcess } from 'child_process'
import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, rm, stat, symlink, unlink } from 'fs/promises'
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

const NPX = 'npx'
const BASE_ARGS = ['-y', 'skills']
const CLI_TIMEOUT_MS = 10 * 60_000
const STOP_GRACE_MS = 3_000
const CLI_OUTPUT_LIMIT = 4 * 1024 * 1024
const CLI_ERROR_LIMIT = 4 * 1024
const SEARCH_API = 'https://skills.sh/api/search'
const SEARCH_LIMIT = 20
const POPULAR_API = 'https://skills.sh/api/skills/all-time/0'
const POPULAR_LIMIT = 100
const POPULAR_TIMEOUT_MS = 10_000
const POPULAR_LIFETIME_MS = 24 * 60 * 60_000

export interface MemberSkillHomes {
  claudeHome: string
  codexHome: string
  antigravityHome: string
}

function skillsEnv(member: MemberSkillHomes | undefined): NodeJS.ProcessEnv {
  if (!member || memberUsers()) return { DISABLE_TELEMETRY: '1' }
  return {
    DISABLE_TELEMETRY: '1',
    CLAUDE_CONFIG_DIR: member.claudeHome,
    CODEX_HOME: member.codexHome,
    HOME: member.claudeHome,
    npm_config_cache: process.env.npm_config_cache ?? join(homedir(), '.npm'),
  }
}

async function runGlobalSkills(args: string[], member?: MemberSkillHomes, env?: NodeJS.ProcessEnv): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'solus-skills-'))
  if (member && memberUsers()) await chmod(cwd, 0o755)
  try {
    return await runCli(launchProcess(NPX, [...BASE_ARGS, ...args], { ...skillsEnv(member), ...env }), cwd)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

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
      grace = setTimeout(() => stopGroup(child, 'SIGKILL'), STOP_GRACE_MS)
    }
    const timer = setTimeout(() => stop(`The skills CLI did not finish in ${CLI_TIMEOUT_MS / 60_000} minutes, so Solus stopped it.`), CLI_TIMEOUT_MS)
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.length > CLI_OUTPUT_LIMIT) stop('The skills CLI wrote more output than Solus reads.')
    })
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-CLI_ERROR_LIMIT) })
    child.once('error', (error) => {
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

const popularSkillsSchema = z.object({
  skills: z.array(z.object({
    source: z.string(),
    skillId: z.string(),
    name: z.string(),
    installs: z.number(),
  })),
})

const installedSkillSchema = z.array(z.object({
  name: z.string().min(1),
  path: z.string().nullable(),
  agents: z.array(z.string()),
  source: z.string().nullable().optional().transform((value) => value ?? null),
})).transform((skills) => skills.flatMap(({ path, ...skill }) => path === null ? [] : [{ ...skill, path }]))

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

let popular: { readAt: number; skills: RemoteSkill[] } | null = null

export async function popularSkills(): Promise<RemoteSkill[]> {
  if (popular && Date.now() - popular.readAt < POPULAR_LIFETIME_MS) return popular.skills
  try {
    const response = await fetch(POPULAR_API, { signal: AbortSignal.timeout(POPULAR_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = popularSkillsSchema.parse(await response.json())
    const byId = new Map(data.skills.map((skill) => [`${skill.source}@${skill.skillId}`, skill]))
    const skills = [...byId]
      .map(([id, skill]) => ({
        id,
        name: skill.name,
        repo: skill.source,
        installs: formatInstalls(skill.installs),
        url: `https://skills.sh/${skill.source}/${skill.skillId}`,
      }))
      .filter((skill) => skillAddArgs(skill.id) !== null)
      .slice(0, POPULAR_LIMIT)
    popular = { readAt: Date.now(), skills }
    return skills
  } catch (err) {
    log.warn('popular_skills_failed', { error: errorMessage(err) })
    if (popular) return popular.skills
    throw new Error('Could not read the popular skills.')
  }
}

const installedPaths = new Map<string, Set<string>>()

export async function listInstalledSkills(member?: MemberSkillHomes): Promise<SkillListResult> {
  try {
    const stdout = await runGlobalSkills(['list', '-g', '--json'], member)
    const skills = installedSkillSchema.parse(JSON.parse(stdout.replace(ANSI, '')))
    installedPaths.set(member?.claudeHome ?? '', new Set(skills.map((skill) => skill.path)))
    return { ok: true, skills, scope: member ? 'member' : 'host' }
  } catch (err) {
    log.warn('skills_list_failed', { error: errorMessage(err) })
    return { ok: false, error: 'Could not load global skills. Try again.' }
  }
}

export async function installedSkillText(path: string, member: MemberSkillHomes | undefined, maxBytes: number): Promise<string | null> {
  const isInstalled = () => installedPaths.get(member?.claudeHome ?? '')?.has(path) === true
  if (!isInstalled()) {
    const installed = await listInstalledSkills(member)
    if (!installed.ok) throw new Error(installed.error)
    if (!isInstalled()) return null
  }
  const file = join(path, 'SKILL.md')
  if (member && memberUsers()) {
    const text = await runCli(launchProcess('cat', [file], skillsEnv(member)), tmpdir())
    return Buffer.byteLength(text) > maxBytes ? null : text
  }
  const stats = await stat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  })
  return stats?.isFile() && stats.size <= maxBytes ? await readFile(file, 'utf8') : null
}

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



const SKILLS_CLI_AGENTS = new Map<AgentId, string>([
  ['claude-code', 'claude-code'],
  ['codex', 'codex'],
  ['opencode', 'opencode'],
  ['antigravity', 'antigravity-cli'],
])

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

export async function installSkill(id: string, agentIds: AgentId[], member?: MemberSkillHomes, githubToken?: string): Promise<SkillInstallResult> {
  if (!id.trim()) return { ok: false, agents: [], error: 'No skill specified' }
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
