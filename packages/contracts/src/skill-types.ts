export interface InstalledSkill {
  name: string
  path: string
  agents: string[]
  source: string | null
}

export type SkillScope = 'host' | 'member'

export type SkillListResult = { ok: true; skills: InstalledSkill[]; scope?: SkillScope } | { ok: false; error: string }
export type SkillRemoveResult = { ok: true } | { ok: false; error: string }

export type SkillSource =
  | { kind: 'github'; owner: string; repo: string }
  | { kind: 'website'; host: string }

const GITHUB_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})$/
const HOST_NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/
const ADD_COMMAND = /^(?:\$\s*)?(?:npx|bunx|pnpx|pnpm\s+dlx|yarn\s+dlx)\s+(?:-y\s+)?skills(?:@\S+)?\s+(?:add|a)\s+/i

export function parseSkillSource(text: string): SkillSource | null {
  const command = text.trim().replace(ADD_COMMAND, '')
  const value = command.split(/\s+/)[0] ?? ''
  const github = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(value)
  if (github || !/^https?:\/\//i.test(value)) {
    const parts = (github ? github[1]! : value).replace(/\/+$/, '').replace(/\.git$/i, '').split('/')
    const [owner, repo] = parts
    if (parts.length !== 2 || !owner || !repo || !GITHUB_NAME.test(owner) || !GITHUB_NAME.test(repo) || repo === '..') return null
    return { kind: 'github', owner, repo }
  }
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  if (!HOST_NAME.test(host) || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null
  return { kind: 'website', host }
}

export function skillSourceName(source: SkillSource): string {
  return source.kind === 'github' ? `${source.owner}/${source.repo}` : source.host
}

export function skillAddArgs(id: string): [source: string, '-s', skill: string] | null {
  const at = id.lastIndexOf('@')
  if (at <= 0) return null
  const sourceText = id.slice(0, at)
  const source = HOST_NAME.test(sourceText) ? parseSkillSource(`https://${sourceText}`) : parseSkillSource(sourceText)
  const skill = id.slice(at + 1)
  if (!source || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(skill)) return null
  return [source.kind === 'github' ? skillSourceName(source) : `https://${source.host}`, '-s', skill]
}

export type SourceSkillsFailure = 'no-access' | 'timeout' | 'invalid' | 'unreachable'

export type SourceSkillsResult =
  | { ok: true; source: string; kind: SkillSource['kind']; skills: import('./types').RemoteSkill[] }
  | { ok: false; error: string; reason?: SourceSkillsFailure }

export interface SkillPreview {
  markdown: string
  compatibility: string | null
  baseUrl: string | null
}

export type SkillPreviewFailure = 'not-found' | 'no-access' | 'unreachable'

export type SkillPreviewResult =
  | { ok: true; preview: SkillPreview }
  | { ok: false; reason: SkillPreviewFailure }

const GITHUB_TOKEN = /^(?:ghp_|gho_|ghu_|ghs_|github_pat_)[A-Za-z0-9_]{20,250}$/

export function isGithubToken(text: string): boolean {
  return GITHUB_TOKEN.test(text)
}

export type SkillProgressPhase = 'cloning' | 'reading' | 'installing' | 'finishing'

export interface SkillProgressEvent {
  operationId: string
  phase: SkillProgressPhase
  percent?: number
  detail?: string
  agents?: import('./types').AgentId[]
}
