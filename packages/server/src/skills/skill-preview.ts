import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseSkillSource, skillAddArgs, skillSourceName, type SkillPreview, type SkillPreviewResult } from '@solus/contracts/skill-types'
import { runAsync } from '../git/exec'
import { GitProcessError } from '../git/git-process'
import { createLogger } from '../logger'
import { githubTokenEnv } from './github-token-env'
import { installedSkillText, type MemberSkillHomes } from './skills-cli'
import { findSkills, frontmatterOf, NO_ACCESS, withCloneDirectory } from './source-skills'

const log = createLogger('skills', 'skill-preview.ts')

const READ_TIMEOUT_MS = 10_000
const CLONE_TIMEOUT_MS = 60_000
const MAX_SKILL_BYTES = 256 * 1024
const MAX_FOUND_PATHS = 5_000
const SKILL_FOLDERS = ['skills', '', 'skills/public', '.claude/skills', '.agents/skills']

const foundPaths = new Map<string, string>()

export async function previewSkill(id: string, url: string, githubToken?: string): Promise<SkillPreviewResult> {
  const target = skillAddArgs(id)
  const source = target ? parseSkillSource(target[0]) : null
  if (!target || !source) return { ok: false, reason: 'not-found' }
  const name = target[2]
  try {
    const preview = source.kind === 'github'
      ? await repositorySkill(skillSourceName(source), name, url, githubToken)
      : await websiteSkill(source.host, name)
    return preview ? { ok: true, preview } : { ok: false, reason: 'not-found' }
  } catch (err) {
    const isRefused = err instanceof GitProcessError && NO_ACCESS.test(err.stderr)
    log.warn('skill_preview_failed', { skillId: id, withToken: githubToken !== undefined, error: err instanceof Error ? err.message : String(err) })
    return { ok: false, reason: isRefused ? 'no-access' : 'unreachable' }
  }
}

export async function readInstalledSkill(path: string, member?: MemberSkillHomes): Promise<SkillPreviewResult> {
  try {
    const text = await installedSkillText(path, member, MAX_SKILL_BYTES)
    return text === null ? { ok: false, reason: 'not-found' } : { ok: true, preview: previewOf(text, null) }
  } catch (err) {
    log.warn('installed_skill_read_failed', { path, error: err instanceof Error ? err.message : String(err) })
    return { ok: false, reason: 'unreachable' }
  }
}

async function repositorySkill(repo: string, name: string, url: string, githubToken: string | undefined): Promise<SkillPreview | null> {
  const tokenEnv = githubTokenEnv(githubToken)
  const headers = tokenEnv ? { authorization: `Bearer ${githubToken}` } : undefined
  const read = (path: string) => fetchText(`https://raw.githubusercontent.com/${repo}/HEAD/${encodedPath(path ? `${path}/SKILL.md` : 'SKILL.md')}`, headers)
  const preview = (path: string, text: string) => previewOf(text, `https://github.com/${repo}/blob/HEAD/${path ? `${encodedPath(path)}/` : ''}`)

  const knownPath = sourcePath(repo, url) ?? foundPaths.get(`${repo}@${slugOf(name)}`) ?? null
  if (knownPath !== null) {
    const text = await read(knownPath)
    if (text !== null) return preview(knownPath, text)
  } else {
    const paths = SKILL_FOLDERS.map((folder) => folder ? `${folder}/${name}` : name)
    const [rootText, ...texts] = await Promise.all(['', ...paths].map(read))
    const index = texts.findIndex((text) => text !== null)
    if (index >= 0) return preview(paths[index]!, texts[index]!)
    if (rootText && slugOf(frontmatterOf(rootText).name ?? repo.split('/')[1]!) === slugOf(name)) return preview('', rootText)
  }

  return await withCloneDirectory(async (parent, clone) => {
    const options = { timeout: CLONE_TIMEOUT_MS, env: { GIT_TERMINAL_PROMPT: '0', ...tokenEnv } }
    await runAsync('git', ['clone', '--depth', '1', '--no-tags', '--single-branch', '--filter=blob:none', '--no-checkout', `https://github.com/${repo}.git`, clone], parent, options)
    await runAsync('git', ['sparse-checkout', 'set', '--no-cone', 'SKILL.md'], clone, options)
    await runAsync('git', ['checkout'], clone, options)
    const skills = await findSkills(clone, repo)
    if (foundPaths.size > MAX_FOUND_PATHS) foundPaths.clear()
    for (const item of skills) foundPaths.set(`${repo}@${slugOf(item.name)}`, sourcePath(repo, item.url) ?? '')
    const skill = skills.find((item) => slugOf(item.name) === slugOf(name)) ?? skills.find((item) => item.url.endsWith(`/${name}`))
    if (!skill) return null
    const path = sourcePath(repo, skill.url) ?? ''
    const file = join(clone, path, 'SKILL.md')
    const stats = await lstat(file)
    if (!stats.isFile() || stats.size > MAX_SKILL_BYTES) return null
    return preview(path, await readFile(file, 'utf8'))
  })
}

async function websiteSkill(host: string, name: string): Promise<SkillPreview | null> {
  for (const folder of ['agent-skills', 'skills']) {
    const baseUrl = `https://${host}/.well-known/${folder}/${name}/`
    const text = await fetchText(`${baseUrl}SKILL.md`)
    if (text !== null) return previewOf(text, baseUrl)
  }
  return null
}

function sourcePath(repo: string, url: string): string | null {
  const root = `https://github.com/${repo}`
  if (url === root) return ''
  if (!url.startsWith(`${root}/tree/HEAD/`)) return null
  const path = url.slice(`${root}/tree/HEAD/`.length)
  return path.split('/').some((part) => part === '' || part === '.' || part === '..') ? null : path
}

function encodedPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

function slugOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
}

function previewOf(text: string, baseUrl: string | null): SkillPreview {
  return {
    markdown: text.replace(/^---\r?\n[\s\S]*?\r?\n---[^\n]*(?:\n|$)/, '').trim(),
    compatibility: frontmatterOf(text).compatibility,
    baseUrl,
  }
}

async function fetchText(url: string, headers?: { authorization: string }): Promise<string | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(READ_TIMEOUT_MS), headers })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    if (response.status >= 400 && response.status < 500 && response.status !== 429) return null
    throw new Error(`HTTP ${response.status}`)
  }
  if (!response.url.startsWith('https://')) throw new Error('The address redirected away from HTTPS.')
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    chunks.push(chunk)
    size += chunk.byteLength
    if (size > MAX_SKILL_BYTES) break
  }
  return Buffer.concat(chunks).toString('utf8')
}
