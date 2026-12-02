/**
 * The skills of one source before any of them is installed (docs/skills.md):
 * a GitHub repository or a website, as `npx skills add <source>` reads them.
 * A repository is cloned as the person who asks, so a private repository they
 * can read works and one they cannot read does not; then each SKILL.md is read.
 * A website lists its skills at `/.well-known/agent-skills/index.json`.
 * Each skill comes back as a `RemoteSkill` with the id `<source>@<name>`,
 * which `skillAddArgs` turns into the CLI's install arguments.
 */

import { chmod, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { RemoteSkill } from '@solus/contracts/types'
import { parseSkillSource, skillSourceName, type SkillProgressEvent, type SourceSkillsResult } from '@solus/contracts/skill-types'
import { runAsync, runStreamed } from '../git/exec'
import { GitProcessError } from '../git/git-process'
import { progressPercent, progressThrottle } from '../execution/sessions/dispatch-repository'
import { memberUsers } from '../host/member-users'
import { githubTokenEnv } from './github-token-env'
import { createLogger } from '../logger'

const log = createLogger('skills', 'source-skills.ts')

const CLONE_TIMEOUT_MS = 5 * 60_000
const FETCH_TIMEOUT_MS = 15_000
/** A skill folder deeper than this is not read. */
const MAX_DEPTH = 6
const MAX_SKILLS = 200
const MAX_DESCRIPTION = 300
/** The CLI's own name rule for a skill it can install (and the agent profile's). */
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
/** Where the CLI reads a website's skills: the current path first, then the earlier one. */
const WELL_KNOWN_INDEXES = ['/.well-known/agent-skills/index.json', '/.well-known/skills/index.json']

export type SkillProgress = (event: Omit<SkillProgressEvent, 'operationId'>) => void

/** What Git writes when GitHub refuses a clone: a private repository the host cannot read looks the same as one that does not exist. */
const NO_ACCESS = /Authentication failed|could not read Username|terminal prompts disabled|Repository not found|returned error: 40[134]|Permission denied/i

export async function listSourceSkills(input: string, onProgress: SkillProgress = () => {}, githubToken?: string): Promise<SourceSkillsResult> {
  const source = parseSkillSource(input)
  if (!source) return { ok: false, reason: 'invalid', error: 'Use a GitHub repository (owner/repo or its URL), or an https:// website that publishes skills.' }
  const name = skillSourceName(source)
  const tokenEnv = githubTokenEnv(githubToken)
  if (githubToken && !tokenEnv) return { ok: false, reason: 'no-access', error: 'That is not a GitHub token. Paste a token that starts with github_pat_ or ghp_.' }
  try {
    const skills = source.kind === 'github' ? await repositorySkills(name, onProgress, tokenEnv) : await websiteSkills(source.host, onProgress)
    log.info('source_skills_listed', { source: name, kind: source.kind, skillCount: skills.length, withToken: tokenEnv !== null })
    return { ok: true, source: name, kind: source.kind, skills }
  } catch (err) {
    log.warn('source_skills_failed', { source: name, kind: source.kind, withToken: tokenEnv !== null, error: err instanceof Error ? err.message : String(err) })
    if (err instanceof GitProcessError && err.reason === 'timeout') return { ok: false, reason: 'timeout', error: `Cloning ${name} took too long. Try again.` }
    if (source.kind === 'github' && err instanceof GitProcessError && NO_ACCESS.test(err.stderr)) {
      return {
        ok: false,
        reason: 'no-access',
        error: tokenEnv
          ? `GitHub refused the token for ${name}. Check that it has Contents: read on this repository.`
          : `This host cannot read ${name}. If the repository is private, give it a GitHub token.`,
      }
    }
    return {
      ok: false,
      reason: 'unreachable',
      error: source.kind === 'github'
        ? `Could not clone github.com/${name}. Check the name, and that this host can reach GitHub.`
        : `Could not read skills from ${name}. The site must publish them at /.well-known/agent-skills/index.json.`,
    }
  }
}

async function repositorySkills(repo: string, onProgress: SkillProgress, tokenEnv: NodeJS.ProcessEnv | null): Promise<RemoteSkill[]> {
  const parent = await mkdtemp(join(tmpdir(), 'solus-source-skills-'))
  // Where each member is their own user, Git runs as them and must write the clone here.
  const isolated = memberUsers() !== null
  if (isolated) await chmod(parent, 0o777)
  const clone = join(parent, 'repo')
  try {
    onProgress({ phase: 'cloning' })
    const mayPublish = progressThrottle(150)
    await runStreamed(['clone', '--depth', '1', '--no-tags', '--single-branch', '--progress', `https://github.com/${repo}.git`, clone], parent, {
      timeout: CLONE_TIMEOUT_MS,
      // A repository that needs a sign-in fails at once instead of waiting for a prompt nobody sees.
      env: { GIT_TERMINAL_PROMPT: '0', ...tokenEnv },
      onStderrLine: (line) => {
        const percent = progressPercent(line)
        if (percent === null || !mayPublish()) return
        // `remote: Counting objects: 40%` is the server's step; the step is the text before the colon either way.
        onProgress({ phase: 'cloning', percent, detail: line.replace(/^remote:\s*/, '').split(':')[0]?.trim() || undefined })
      },
    })
    onProgress({ phase: 'reading' })
    return await findSkills(clone, repo)
  } finally {
    // A clone that Git made as a member is theirs: only they can delete what is inside it.
    if (isolated) await runAsync('rm', ['-rf', clone], parent).catch(() => {})
    await rm(parent, { recursive: true, force: true }).catch(() => {})
  }
}

const wellKnownIndexSchema = z.object({
  skills: z.array(z.object({ name: z.string(), description: z.string().optional() })).max(1000),
})

async function websiteSkills(host: string, onProgress: SkillProgress): Promise<RemoteSkill[]> {
  onProgress({ phase: 'reading', detail: host })
  for (const path of WELL_KNOWN_INDEXES) {
    const response = await fetch(`https://${host}${path}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: 'application/json' } })
    if (response.status === 404) continue
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    // A redirect may change the host; it must stay HTTPS.
    if (!response.url.startsWith('https://')) throw new Error('The site redirected away from HTTPS.')
    const index = wellKnownIndexSchema.parse(await response.json())
    const skills = new Map<string, RemoteSkill>()
    for (const skill of index.skills) {
      if (!SKILL_NAME.test(skill.name) || skills.has(skill.name) || skills.size >= MAX_SKILLS) continue
      skills.set(skill.name, {
        id: `${host}@${skill.name}`,
        name: skill.name,
        repo: host,
        url: `https://${host}`,
        ...descriptionOf(skill.description ?? null),
      })
    }
    return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name))
  }
  throw new Error('No skills index')
}

function descriptionOf(description: string | null): Pick<RemoteSkill, 'description'> {
  if (!description) return {}
  const text = description.replace(/\s+/g, ' ').trim()
  return { description: text.length > MAX_DESCRIPTION ? `${text.slice(0, MAX_DESCRIPTION - 1)}…` : text }
}

/**
 * The skills the CLI installs from this clone: a SKILL.md at the root is the
 * repository's one skill; otherwise each folder that holds a SKILL.md is one.
 */
export async function findSkills(root: string, repo: string): Promise<RemoteSkill[]> {
  const rootSkill = await skillAt(root, '', repo)
  if (rootSkill) return [rootSkill]
  const skills = new Map<string, RemoteSkill>()
  await walk(root, '', 0, repo, skills)
  return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name))
}

async function walk(root: string, relative: string, depth: number, repo: string, skills: Map<string, RemoteSkill>): Promise<void> {
  if (depth >= MAX_DEPTH || skills.size >= MAX_SKILLS) return
  const entries = await readdir(join(root, relative), { withFileTypes: true }).catch(() => [])
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name === '.git' || entry.name === 'node_modules') continue
    const path = relative ? `${relative}/${entry.name}` : entry.name
    const skill = await skillAt(root, path, repo)
    if (skill) {
      // Two folders with one name: the CLI installs one of them, so list one.
      if (!skills.has(skill.name) && skills.size < MAX_SKILLS) skills.set(skill.name, skill)
      continue
    }
    await walk(root, path, depth + 1, repo, skills)
  }
}

async function skillAt(root: string, relative: string, repo: string): Promise<RemoteSkill | null> {
  const file = join(root, relative, 'SKILL.md')
  const stats = await stat(file).catch(() => null)
  if (!stats?.isFile()) return null
  const { name, description } = frontmatterOf(await readFile(file, 'utf8'))
  const skillName = name ?? (relative.split('/').at(-1) || repo.split('/')[1]!)
  if (!SKILL_NAME.test(skillName)) return null
  return {
    id: `${repo}@${skillName}`,
    name: skillName,
    repo,
    url: `https://github.com/${repo}${relative ? `/tree/HEAD/${relative}` : ''}`,
    ...descriptionOf(description),
  }
}

/** The two fields of a SKILL.md's front matter that name and describe the skill. */
export interface SkillFrontmatter {
  name: string | null
  description: string | null
}

/** `name` and `description` of a SKILL.md's front matter. A folded (`>`) or literal (`|`) value takes the indented lines below it. */
export function frontmatterOf(text: string): SkillFrontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!match) return { name: null, description: null }
  const lines = match[1]!.split(/\r?\n/)
  const field = (key: string): string | null => {
    const index = lines.findIndex((line) => line.startsWith(`${key}:`))
    if (index < 0) return null
    let value = lines[index]!.slice(key.length + 1).trim()
    if (/^[>|][+-]?$/.test(value)) {
      const block: string[] = []
      for (const line of lines.slice(index + 1)) {
        if (line.trim() && !/^\s/.test(line)) break
        block.push(line.trim())
      }
      value = block.join(' ')
    }
    value = value.replace(/^(['"])(.*)\1$/, '$2').trim()
    return value || null
  }
  return { name: field('name'), description: field('description') }
}
