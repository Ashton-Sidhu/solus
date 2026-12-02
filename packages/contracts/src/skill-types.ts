/** Global skills reported by the skills CLI on the selected host, or in the caller's seats there. */
export interface InstalledSkill {
  name: string
  path: string
  agents: string[]
  source: string | null
}

/**
 * `host`: the host's own global skills, for every agent on it. `member`: an
 * organization member's own skills on a shared host, in their seats.
 */
export type SkillScope = 'host' | 'member'

export type SkillListResult = { ok: true; skills: InstalledSkill[]; scope?: SkillScope } | { ok: false; error: string }
export type SkillRemoveResult = { ok: true } | { ok: false; error: string }

/**
 * Where skills come from, before one is installed. `github`: a repository,
 * which the host clones. `website`: a site that lists its skills at
 * `/.well-known/agent-skills/index.json`, as `npx skills add https://<host>` reads it.
 */
export type SkillSource =
  | { kind: 'github'; owner: string; repo: string }
  | { kind: 'website'; host: string }

const GITHUB_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})$/
const HOST_NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/
/** What a person copies from a setup page: `npx skills add <source>`, with any runner and flags. */
const ADD_COMMAND = /^(?:\$\s*)?(?:npx|bunx|pnpx|pnpm\s+dlx|yarn\s+dlx)\s+(?:-y\s+)?skills(?:@\S+)?\s+(?:add|a)\s+/i

/**
 * Reads `owner/repo`, a github.com URL of a repository, an `https://` website,
 * or `npx skills add <one of those>`. A GitHub URL of a branch or folder
 * (`/tree/…`) is not read: the skills CLI installs from the default branch.
 * Answers null for any other text, so a search term stays a search term.
 */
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
  // Only a public name over HTTPS: the host fetches it, so no address on its own network.
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  if (!HOST_NAME.test(host) || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null
  return { kind: 'website', host }
}

/**
 * The name the skills CLI records for a source in `skills list`: `owner/repo`
 * or the website's host. A `RemoteSkill` carries it as `repo`, and its id is
 * `<this>@<skill>`.
 */
export function skillSourceName(source: SkillSource): string {
  return source.kind === 'github' ? `${source.owner}/${source.repo}` : source.host
}

/**
 * The arguments of `skills add` for an id `<source>@<skill>`. The CLI reads
 * `<host>@<skill>` as a Git address, so a website's source is given as its URL
 * and the skill with `-s`. Null for an id that is not one source and one skill.
 */
export function skillAddArgs(id: string): [source: string, '-s', skill: string] | null {
  const at = id.lastIndexOf('@')
  if (at <= 0) return null
  const sourceText = id.slice(0, at)
  // `skills list` names a website by its bare host, which a person's text never means.
  const source = HOST_NAME.test(sourceText) ? parseSkillSource(`https://${sourceText}`) : parseSkillSource(sourceText)
  const skill = id.slice(at + 1)
  if (!source || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(skill)) return null
  return [source.kind === 'github' ? skillSourceName(source) : `https://${source.host}`, '-s', skill]
}

/**
 * Why a source could not be read. `no-access`: GitHub refused the clone, as it
 * does for a private repository the host cannot read; a token can help.
 * `timeout`: the clone took too long. `invalid`: the text names no source.
 * `unreachable`: anything else, such as a website with no skills index.
 */
export type SourceSkillsFailure = 'no-access' | 'timeout' | 'invalid' | 'unreachable'

export type SourceSkillsResult =
  | { ok: true; source: string; kind: SkillSource['kind']; skills: import('./types').RemoteSkill[] }
  | { ok: false; error: string; reason?: SourceSkillsFailure }

/**
 * A GitHub token a person gives for one read or install of a private
 * repository: a classic (`ghp_`), fine-grained (`github_pat_`), or OAuth
 * (`gho_`) token. The host uses it for that call only and never keeps it.
 */
const GITHUB_TOKEN = /^(?:ghp_|gho_|ghu_|ghs_|github_pat_)[A-Za-z0-9_]{20,250}$/

export function isGithubToken(text: string): boolean {
  return GITHUB_TOKEN.test(text)
}

/**
 * What one skills operation does now, sent only to the client that asked.
 * `cloning`: Git copies a repository; `percent` and `detail` are Git's own
 * (`Receiving objects`). `reading`: the host looks for SKILL.md files, or
 * reads a website's list of skills.
 * `installing`: the skills CLI downloads the skill and installs it for each
 * agent in `agents`. `finishing`: the host reloads its commands.
 */
export type SkillProgressPhase = 'cloning' | 'reading' | 'installing' | 'finishing'

export interface SkillProgressEvent {
  /** The id the client gave the call, so it reads only its own progress. */
  operationId: string
  phase: SkillProgressPhase
  /** 0–100, only while Git reports a percentage. */
  percent?: number
  /** Git's step, such as `Receiving objects`. */
  detail?: string
  /** While `installing`: the agents the skill is installed for. */
  agents?: import('./types').AgentId[]
}
