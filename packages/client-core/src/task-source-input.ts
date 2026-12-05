import type { IssueSource } from '@solus/contracts/task-sources'

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com'])
const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const GITHUB_REPO = /^[A-Za-z0-9._-]{1,100}$/
const GITHUB_RESERVED_OWNERS = new Set(['orgs', 'users'])

export function parseManualTaskSource(text: string): IssueSource | null {
  const trimmed = text.trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  const segments = githubPathSegments(trimmed)
  if (!segments) return null
  const [first, second] = segments
  if (GITHUB_RESERVED_OWNERS.has(first ?? '')) return projectSourceOf(segments)
  if (segments.length !== 2 || !first || !second) return null
  const repo = second.endsWith('.git') ? second.slice(0, -'.git'.length) : second
  if (!GITHUB_OWNER.test(first) || !GITHUB_REPO.test(repo) || repo === '.' || repo === '..')
    return null
  return { kind: 'github-repo', owner: first, repo }
}

function projectSourceOf(segments: readonly string[]): IssueSource | null {
  const [, owner, section, number, ...rest] = segments
  if (!owner || !GITHUB_OWNER.test(owner)) return null
  if (section !== 'projects' || !number || !/^[1-9]\d*$/.test(number)) return null
  if (rest.length !== 0 && !(rest.length === 2 && rest[0] === 'views')) return null
  const projectNumber = Number(number)
  if (!Number.isSafeInteger(projectNumber)) return null
  return { kind: 'github-project', owner, number: projectNumber }
}

function githubPathSegments(text: string): string[] | null {
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text)
  const firstSegment = text.split('/')[0] ?? ''
  const looksLikeHost = !hasScheme && firstSegment.includes('.')
  if (!hasScheme && !looksLikeHost) return text.split('/').filter(Boolean)
  if (!URL.canParse(hasScheme ? text : `https://${text}`)) return null
  const url = new URL(hasScheme ? text : `https://${text}`)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (!GITHUB_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password || url.port)
    return null
  return url.pathname.split('/').filter(Boolean)
}
