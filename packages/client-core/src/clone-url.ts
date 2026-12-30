interface PageProvider {
  readonly ownsHost: (hostname: string) => boolean
  readonly repositoryUrlFromPage?: (url: URL, known: boolean) => string | null
}

const GITCAFE_HOSTS = new Set(['git.cafe', 'staging.git.cafe'])
const TANSTACK_SOURCE_HOST = 'source.tanstack.com'
const CURSOR_ORIGIN_GIT_HOST = 'origin.cursor.com'
// The login of a GitHub Enterprise managed user holds an underscore (octocat_acme).
const REPOSITORY_SHORTHAND = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,37}[A-Za-z0-9-])?\/[A-Za-z0-9._-]+(?:\.git)?$/
const INCOMPLETE_GITHUB_OWNER_PATH = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})\/+$/
// A command with options, a target folder, or a local path does not match, so it stays as typed.
const CLONE_COMMAND_URL = /^(?:git|gh\s+repo)\s+clone\s+((?:https?:\/\/|ssh:\/\/|git@)[^\s"'&;|]+)$/
const GH_CLONE_COMMAND_REPOSITORY = /^gh\s+repo\s+clone\s+(\S+)$/

const GITHUB_PAGE = /^\/(?!(?:orgs|organizations|enterprises|settings|marketplace|sponsors|apps|topics|collections|users|pulls|issues)\/)([^/]+\/[^/]+)(?:\/?$|\/(?:tree|blob|blame|raw|pulls?|issues|commits?|compare|releases|tags|branches|actions|discussions|wiki|labels|milestones?|projects|packages|deployments|settings|security|insights|pulse|graphs|network|activity|forks?|stargazers|watchers|custom-properties|attestations|edit|new|upload|delete|search|find|community|codespaces)(?:\/|$))/u

const FORGEJO_PAGE = /^\/([^/]+(?:\/[^/]+)+?)\/src\/(?:branch|tag|commit)\/[^/]/u
// These servers have no mount path, so a repository is always the first two segments.
const FORGEJO_ROOT_MOUNTED_HOSTS = new Set(['codeberg.org', 'gitea.com'])
// `/owner/-/projects` is a board of the owner and names no repository.
const FORGEJO_ROOT_MOUNTED_PAGE = /^\/(?!(?:org|user|-)\/)([^/]+\/(?!-\/)[^/]+)\/(?:src|raw|blame|commits?|issues|pulls|compare|releases|tags|branches|labels|milestones|activity|actions|projects|packages|forks|stars|watchers|settings|wiki)(?:\/|$)/u
const FORGEJO_HOME = /^\/(?!(?:explore|notifications|org|repo|user|-)\/)([^/]+\/[^/]+)\/?$/u

const BITBUCKET_CLOUD_HOST = 'bitbucket.org'
const BITBUCKET_PAGE = /^\/([^/]+\/[^/]+)\/(?:src|pull-requests|commits)\/[^/]/u
// `/workspace-name/workspace/pull-requests` lists the pull requests of a workspace.
const BITBUCKET_CLOUD_PAGE = /^\/(?![^/]+\/workspace\/pull-requests\/?$)([^/]+\/[^/]+)\/(?:(?:src|raw|annotate|history-node|diff|pull-requests|commits|branch|branches|pipelines|deployments|jira|admin)(?:\/|$)|downloads\/?$)/u
const BITBUCKET_CLOUD_HOME = /^\/(?!(?:account|dashboard|product|repo|site|socialauth)\/)([^/]+\/[^/]+)\/?$/u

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
    const page = FORGEJO_ROOT_MOUNTED_HOSTS.has(url.hostname) ? FORGEJO_ROOT_MOUNTED_PAGE : FORGEJO_PAGE
    const repositoryUrl = repositoryUrlFromPath(url, page) ?? (known ? repositoryUrlFromPath(url, FORGEJO_HOME) : null)
    return repositoryUrl === null || known ? repositoryUrl : url.href
  },
}
const GITHUB: PageProvider = {
  ownsHost: isGitHubHost,
  repositoryUrlFromPage: onHost(isGitHubHost, GITHUB_PAGE),
}
const GITLAB: PageProvider = {
  ownsHost: (hostname) => hostname === 'gitlab.com' || hostname.split('.').includes('gitlab'),
  repositoryUrlFromPage: (url) => repositoryUrlFromPath(url, /^\/([^/]+(?:\/[^/]+)+?)\/-\//u),
}
const AZURE_DEVOPS: PageProvider = { ownsHost: isAzureHost }
const BITBUCKET: PageProvider = {
  ownsHost: isBitbucketHost,
  repositoryUrlFromPage: (url) => {
    if (url.hostname === BITBUCKET_CLOUD_HOST) {
      return repositoryUrlFromPath(url, BITBUCKET_CLOUD_PAGE) ?? repositoryUrlFromPath(url, BITBUCKET_CLOUD_HOME)
    }
    return isBitbucketHost(url.hostname) ? repositoryUrlFromPath(url, BITBUCKET_PAGE) : null
  },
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

/** The URL that a copied `git clone` or `gh repo clone` command clones. Other text comes back trimmed. */
export function unwrapCloneCommand(input: string): string {
  const trimmed = input.trim()
  const url = CLONE_COMMAND_URL.exec(trimmed)?.[1]
  if (url) return url
  const repository = GH_CLONE_COMMAND_REPOSITORY.exec(trimmed)?.[1]
  return repository && REPOSITORY_SHORTHAND.test(repository) ? githubCloneUrl(repository) : trimmed
}

export function normalizePastedCloneUrl(input: string): string {
  const trimmed = unwrapCloneCommand(input)
  if (REPOSITORY_SHORTHAND.test(trimmed)) return githubCloneUrl(trimmed)
  const repositoryUrl = repositoryUrlFromPage(trimmed)
  if (repositoryUrl === null) return trimmed
  return repositoryUrl.endsWith('.git') ? repositoryUrl : `${repositoryUrl}.git`
}

export function isIncompleteGithubOwnerPath(input: string): boolean {
  return INCOMPLETE_GITHUB_OWNER_PATH.test(input.trim())
}
