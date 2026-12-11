export const GITHUB_TERMS = {
  shortLabel: 'PR',
  shortLabelWithArticle: 'a PR',
  singular: 'pull request',
  plural: 'pull requests',
} as const

export interface ReferenceAutolink {
  readonly index: number
  readonly text: string
  readonly label: string
  readonly url: string
  readonly kind: 'reference' | 'commit' | 'mention'
}

export interface GithubMediaUrl {
  readonly fetchUrl: string
  readonly fileName: string
  readonly kind?: 'image' | 'video'
  readonly immutable?: true
}

const REFERENCE =
  /(?<![\w./\\-])(?:([\w.-]+\/[\w.-]+|[\w-]+)?#([1-9]\d*)|(?:([\w.-]+\/[\w.-]+|[\w-]+)@)?([a-f\d]{7,40})(?![\w])|@([a-z\d](?:[a-z\d-]*[a-z\d])?(?:\/[a-z\d][a-z\d-]*)?))(?![\w])/giu
const CANDIDATE = /[#@]|\b[a-f\d]{7,40}\b/iu
const SHORT_SHA_LENGTH = 7
const PULL_REQUEST_PATH = /^\/([^/]+\/[^/]+)\/pull\/(\d+)(?:\/|$)/u

const WEB_HOSTS = new Set(['github.com', 'www.github.com'])
const RAW_HOST = 'raw.githubusercontent.com'
const LFS_HOST = 'media.githubusercontent.com'
const ATTACHMENT_PATH_PATTERN = /^\/user-attachments\/assets\/[\w-]+$/u
const LEGACY_ATTACHMENT_PATH_PATTERN = /^\/[^/]+\/[^/]+\/assets\/\d+\/[\w-]+$/u
const REPOSITORY_FILE_PATTERN = /^\/([^/]+)\/([^/]+)\/(?:raw|blob)\/(.*[^/])$/u
const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/u

function httpUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

export function githubRepositoryUrl(pullRequestUrl: string): string | null {
  const url = httpUrl(pullRequestUrl)
  const match = url ? PULL_REQUEST_PATH.exec(url.pathname) : null
  const number = Number(match?.[2])
  return url && match?.[1] && Number.isSafeInteger(number) && number > 0 ? `${url.origin}/${match[1]}` : null
}

export function githubReferenceAutolinks(text: string, repositoryUrl: string): ReadonlyArray<ReferenceAutolink> {
  if (!CANDIDATE.test(text)) return []
  let url: URL
  try {
    url = new URL(repositoryUrl)
  } catch {
    return []
  }
  const [owner, repo] = url.pathname.split('/').filter(Boolean)
  if (!owner || !repo || !/^https?:$/u.test(url.protocol)) return []
  const repository = (qualifier: string | undefined) =>
    qualifier?.includes('/') ? qualifier : qualifier ? `${qualifier}/${repo}` : `${owner}/${repo}`
  const links: ReferenceAutolink[] = []
  for (const match of text.matchAll(REFERENCE)) {
    const [matched, issueRepo, number, commitRepo, sha, mention] = match
    if (number) {
      links.push({ index: match.index, text: matched, label: matched, url: `${url.origin}/${repository(issueRepo)}/issues/${number}`, kind: 'reference' })
    } else if (sha) {
      if (!/[a-f]/iu.test(sha)) continue
      links.push({
        index: match.index,
        text: matched,
        label: `${commitRepo ? `${commitRepo}@` : ''}${sha.slice(0, SHORT_SHA_LENGTH)}`,
        url: `${url.origin}/${repository(commitRepo)}/commit/${sha}`,
        kind: 'commit',
      })
    } else if (mention) {
      const [organization, team] = mention.split('/')
      links.push({ index: match.index, text: matched, label: matched, url: `${url.origin}/${team ? `orgs/${organization}/teams/${team}` : mention}`, kind: 'mention' })
    }
  }
  return links
}

function mediaFileName(fetchUrl: string): string {
  const segment = new URL(fetchUrl).pathname.split('/').pop() ?? ''
  let decoded: string
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    decoded = segment
  }
  const name = decoded.replace(/[\p{Cc}\\/]/gu, '')
  return name.length > 0 ? name : 'github-media'
}

function media(fetchUrl: string, extra: Pick<GithubMediaUrl, 'kind' | 'immutable'> = {}): GithubMediaUrl {
  return { fetchUrl, fileName: mediaFileName(fetchUrl), ...extra }
}

function rawFile(fetchUrl: string): GithubMediaUrl {
  const ref = new URL(fetchUrl).pathname.split('/')[3] ?? ''
  return media(fetchUrl, COMMIT_SHA_PATTERN.test(ref) ? { immutable: true } : {})
}

export function githubMediaUrl(value: string): GithubMediaUrl | null {
  const url = httpUrl(value)
  if (url === null || url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  if (host === RAW_HOST) return rawFile(`https://${host}${url.pathname}${url.search}`)
  if (host === LFS_HOST) return media(`https://${host}${url.pathname}${url.search}`)
  if (!WEB_HOSTS.has(host)) return null
  if (ATTACHMENT_PATH_PATTERN.test(url.pathname)) return media(`https://github.com${url.pathname}`, { kind: 'video', immutable: true })
  if (LEGACY_ATTACHMENT_PATH_PATTERN.test(url.pathname)) return media(`https://github.com${url.pathname}`, { immutable: true })
  const repositoryFile = REPOSITORY_FILE_PATTERN.exec(url.pathname)
  return repositoryFile ? rawFile(`https://${RAW_HOST}/${repositoryFile[1]}/${repositoryFile[2]}/${repositoryFile[3]}`) : null
}

export function resolveGithubMediaUrl(url: string, pullRequestUrl: string): string {
  if (!/^\/(?![/\\])/u.test(url)) return url
  try {
    return new URL(url, pullRequestUrl).href
  } catch {
    return url
  }
}
