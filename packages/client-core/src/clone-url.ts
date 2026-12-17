interface PageProvider {
  readonly ownsHost: (hostname: string) => boolean
  readonly repositoryUrlFromPage?: (url: URL, known: boolean) => string | null
}

const GITCAFE_HOSTS = new Set(['git.cafe', 'staging.git.cafe'])
const TANSTACK_SOURCE_HOST = 'source.tanstack.com'
const CURSOR_ORIGIN_GIT_HOST = 'origin.cursor.com'
const REPOSITORY_SHORTHAND = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]+(?:\.git)?$/
const INCOMPLETE_GITHUB_OWNER_PATH = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})\/+$/

function labels(hostname: string): string[] {
  return hostname.toLowerCase().split('.')
}

function isGitHubHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'github.com' || host.endsWith('.ghe.com') || labels(host).includes('github')
}

function isForgejoHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'codeberg.org' || labels(host).includes('forgejo') || labels(host).includes('gitea')
}

function isBitbucketHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'bitbucket.org' || host.endsWith('.bitbucket.org') || labels(host).includes('bitbucket')
}

function isAzureHost(hostname: string): boolean {
  return hostname === 'dev.azure.com' || hostname.endsWith('.dev.azure.com') || hostname.endsWith('.visualstudio.com')
}

function repositoryUrlFromPath(url: URL, route: RegExp): string | null {
  const repository = route.exec(url.pathname)?.[1]
  if (!repository) return null
  const repositoryUrl = new URL(url)
  repositoryUrl.pathname = `/${repository}`
  repositoryUrl.search = ''
  repositoryUrl.hash = ''
  return repositoryUrl.href
}

function onHost(isHost: (hostname: string) => boolean, route: RegExp) {
  return (url: URL) => (isHost(url.hostname) ? repositoryUrlFromPath(url, route) : null)
}

const GITCAFE: PageProvider = {
  ownsHost: (hostname) => GITCAFE_HOSTS.has(hostname),
  repositoryUrlFromPage: onHost((hostname) => GITCAFE_HOSTS.has(hostname.toLowerCase()), /^\/([^/]+\/[^/]+)\/(?:tree|blob)\/[^/]/u),
}
const TANSTACK_SOURCE: PageProvider = {
  ownsHost: (hostname) => hostname.toLowerCase() === TANSTACK_SOURCE_HOST,
  repositoryUrlFromPage: onHost((hostname) => hostname.toLowerCase() === TANSTACK_SOURCE_HOST, /^\/(@[^/@]+\/[^/]+)\/(?:tree|blob)\/[^/]/u),
}
const CURSOR_ORIGIN: PageProvider = { ownsHost: (hostname) => hostname === CURSOR_ORIGIN_GIT_HOST }
const FORGEJO: PageProvider = {
  ownsHost: isForgejoHost,
  repositoryUrlFromPage: (url, known) => {
    if (url.pathname.replace(/\/$/u, '').endsWith('.git')) return null
    const repositoryUrl = repositoryUrlFromPath(url, /^\/([^/]+(?:\/[^/]+)+?)\/src\/(?:branch|tag|commit)\/[^/]/u)
    return repositoryUrl === null || known ? repositoryUrl : url.href
  },
}
const GITHUB: PageProvider = {
  ownsHost: isGitHubHost,
  repositoryUrlFromPage: onHost(isGitHubHost, /^\/([^/]+\/[^/]+)\/(?:tree|blob|pull|issues|commit)\/[^/]/u),
}
const GITLAB: PageProvider = {
  ownsHost: (hostname) => hostname === 'gitlab.com' || hostname.split('.').includes('gitlab'),
  repositoryUrlFromPage: (url) => repositoryUrlFromPath(url, /^\/([^/]+(?:\/[^/]+)+?)\/-\//u),
}
const AZURE_DEVOPS: PageProvider = { ownsHost: isAzureHost }
const BITBUCKET: PageProvider = {
  ownsHost: isBitbucketHost,
  repositoryUrlFromPage: onHost(isBitbucketHost, /^\/([^/]+\/[^/]+)\/src\/[^/]/u),
}

const RECOGNITION_ORDER = [GITCAFE, TANSTACK_SOURCE, CURSOR_ORIGIN, FORGEJO, GITHUB, GITLAB, AZURE_DEVOPS, BITBUCKET]

function httpUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

export function repositoryUrlFromPage(value: string): string | null {
  const url = httpUrl(value)
  if (url === null) return null
  const owner = RECOGNITION_ORDER.find((provider) => provider.ownsHost(url.hostname))
  if (owner) return owner.repositoryUrlFromPage?.(url, true) ?? null
  if (url.pathname.replace(/\/$/u, '').endsWith('.git')) return null
  const [repositoryUrl, ...others] = new Set(
    RECOGNITION_ORDER.flatMap((provider) => provider.repositoryUrlFromPage?.(url, false) ?? []),
  )
  return repositoryUrl !== undefined && repositoryUrl !== url.href && others.length === 0 ? repositoryUrl : null
}

export function githubCloneUrl(repository: string): string {
  return `https://github.com/${repository.endsWith('.git') ? repository : `${repository}.git`}`
}

export function normalizePastedCloneUrl(input: string): string {
  const trimmed = input.trim()
  if (REPOSITORY_SHORTHAND.test(trimmed)) return githubCloneUrl(trimmed)
  const repositoryUrl = repositoryUrlFromPage(trimmed)
  if (repositoryUrl === null) return trimmed
  return repositoryUrl.endsWith('.git') ? repositoryUrl : `${repositoryUrl}.git`
}

export function isIncompleteGithubOwnerPath(input: string): boolean {
  return INCOMPLETE_GITHUB_OWNER_PATH.test(input.trim())
}
