import type {
  PrLifecycleAction,
  PrLifecycleUpdate,
  PrMergeMethod,
  PrRevertResult,
  PrReviewerCandidate,
  PrReviewCapabilities,
  PrStateAction,
  PrViewerPermissions,
  PullRequest,
  RepoRef,
} from '@solus/contracts/providers'
import { GitHubReauthRequiredError, type GitHubClient } from './octokit'
import { MERGE_QUEUE_FIELDS, mergeQueueOf, type GithubQueueFields } from './merge-queue'

interface RepositoryAccess {
  viewer: string
  author: string
  canWrite: boolean
  canTriage: boolean
  allowMergeCommit: boolean
  allowSquashMerge: boolean
  allowRebaseMerge: boolean
  allowAutoMerge: boolean
  defaultMergeMethod?: PrMergeMethod
  branchMergeMethods?: PrMergeMethod[] | null
}

interface RepositorySettings {
  canWrite: boolean
  canTriage: boolean
  allowMergeCommit: boolean
  allowSquashMerge: boolean
  allowRebaseMerge: boolean
  allowAutoMerge: boolean
  defaultMergeMethod?: PrMergeMethod
}

export interface PullRequestAccess {
  viewer: string
  capabilities: PrReviewCapabilities
  viewerPermissions: PrViewerPermissions
}

const repositorySettingsByClient = new WeakMap<GitHubClient, Map<string, Promise<RepositorySettings>>>()

const MERGE_METHODS_QUERY = `
  query($owner: String!, $repo: String!) {
    repository(owner: $owner, name: $repo) {
      mergeCommitAllowed
      squashMergeAllowed
      rebaseMergeAllowed
      autoMergeAllowed
      viewerDefaultMergeMethod
    }
  }
`

interface MergeMethodsResponse {
  repository: {
    mergeCommitAllowed: boolean
    squashMergeAllowed: boolean
    rebaseMergeAllowed: boolean
    autoMergeAllowed: boolean
    viewerDefaultMergeMethod?: string | null
  } | null
}

async function mergeMethodSettings(
  client: GitHubClient,
  repo: RepoRef,
  restFallback: {
    merge: boolean | null | undefined
    squash: boolean | null | undefined
    rebase: boolean | null | undefined
    autoMerge: boolean | null | undefined
  },
): Promise<Pick<
  RepositorySettings,
  'allowMergeCommit' | 'allowSquashMerge' | 'allowRebaseMerge' | 'allowAutoMerge' | 'defaultMergeMethod'
>> {
  const result = await client.graphql<MergeMethodsResponse>(MERGE_METHODS_QUERY, {
    owner: repo.owner,
    repo: repo.repo,
  })
  if (result.repository) {
    return {
      allowMergeCommit: result.repository.mergeCommitAllowed,
      allowSquashMerge: result.repository.squashMergeAllowed,
      allowRebaseMerge: result.repository.rebaseMergeAllowed,
      allowAutoMerge: result.repository.autoMergeAllowed,
      defaultMergeMethod: githubAutoMergeMethod(result.repository.viewerDefaultMergeMethod),
    }
  }

  return {
    allowMergeCommit: restFallback.merge ?? true,
    allowSquashMerge: restFallback.squash ?? true,
    allowRebaseMerge: restFallback.rebase ?? true,
    allowAutoMerge: restFallback.autoMerge ?? false,
  }
}

export interface GithubRepositoryFacts {
  viewerPermission: 'ADMIN' | 'MAINTAIN' | 'WRITE' | 'TRIAGE' | 'READ' | null
  mergeCommitAllowed: boolean
  squashMergeAllowed: boolean
  rebaseMergeAllowed: boolean
  autoMergeAllowed: boolean
  viewerDefaultMergeMethod?: string | null
}

export const GITHUB_REPOSITORY_FACTS_FIELDS =
  'viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed viewerDefaultMergeMethod'

export function rememberGithubRepositoryFacts(client: GitHubClient, repo: RepoRef, facts: GithubRepositoryFacts): void {
  let cache = repositorySettingsByClient.get(client)
  if (!cache) {
    cache = new Map()
    repositorySettingsByClient.set(client, cache)
  }
  const key = `${repo.host}/${repo.owner}/${repo.repo}`
  if (cache.has(key)) return
  cache.set(key, Promise.resolve(githubRepositorySettings(facts)))
}

export function githubRepositorySettings(facts: GithubRepositoryFacts): RepositorySettings {
  const canWrite = facts.viewerPermission === 'ADMIN' || facts.viewerPermission === 'MAINTAIN' || facts.viewerPermission === 'WRITE'
  return {
    canWrite,
    canTriage: canWrite || facts.viewerPermission === 'TRIAGE',
    allowMergeCommit: facts.mergeCommitAllowed,
    allowSquashMerge: facts.squashMergeAllowed,
    allowRebaseMerge: facts.rebaseMergeAllowed,
    allowAutoMerge: facts.autoMergeAllowed,
    defaultMergeMethod: githubAutoMergeMethod(facts.viewerDefaultMergeMethod),
  }
}

export async function githubPullRequestAccessFor(
  client: GitHubClient,
  repo: RepoRef,
  viewer: string,
  author: string,
): Promise<ReturnType<typeof githubPullRequestAccess>> {
  let cache = repositorySettingsByClient.get(client)
  if (!cache) {
    cache = new Map()
    repositorySettingsByClient.set(client, cache)
  }
  const key = `${repo.host}/${repo.owner}/${repo.repo}`
  let settings = cache.get(key)
  if (!settings) {
    settings = client.rest.repos.get({ owner: repo.owner, repo: repo.repo })
      .then(async ({ data }) => ({
        canWrite: !!(data.permissions?.push || data.permissions?.maintain || data.permissions?.admin),
        canTriage: !!data.permissions?.triage,
        ...(await mergeMethodSettings(client, repo, {
          merge: data.allow_merge_commit,
          squash: data.allow_squash_merge,
          rebase: data.allow_rebase_merge,
          autoMerge: data.allow_auto_merge,
        })),
      }))
      .catch((error) => {
        cache?.delete(key)
        throw error
      })
    cache.set(key, settings)
  }
  return githubPullRequestAccess({ viewer, author, ...await settings }, repo.host)
}

export interface GithubBranchMergeRule {
  type: string
  parameters?: { allowed_merge_methods?: string[] }
}

export function branchMergeMethods(
  rules: GithubBranchMergeRule[],
  protectionRequiresLinearHistory: boolean,
): PrMergeMethod[] | null {
  const limits: PrMergeMethod[][] = []
  if (protectionRequiresLinearHistory) limits.push(['squash', 'rebase'])
  for (const rule of rules) {
    if (rule.type === 'required_linear_history') limits.push(['squash', 'rebase'])
    const named = rule.type === 'pull_request' ? rule.parameters?.allowed_merge_methods : undefined
    if (named) limits.push(named.flatMap((method) => githubAutoMergeMethod(method) ?? []))
  }
  if (limits.length === 0) return null
  return limits.reduce((allowed, limit) => allowed.filter((method) => limit.includes(method)))
}

export function githubPullRequestAccess(access: RepositoryAccess, host?: string): PullRequestAccess {
  const isAuthor = access.viewer.toLowerCase() === access.author.toLowerCase()
  const lifecycle: PrLifecycleAction[] = access.canWrite || isAuthor
    ? ['close', 'reopen', 'ready', 'draft']
    : []
  if (access.canWrite) lifecycle.unshift('merge')
  if (access.canWrite && access.allowAutoMerge) lifecycle.push('enable-auto-merge', 'disable-auto-merge')
  if (access.canWrite) lifecycle.push('revert', 'merge-stack', 'approve-workflows')
  const supported: PrLifecycleAction[] = ['merge', 'close', 'reopen', 'ready', 'draft']
  if (access.allowAutoMerge) supported.push('enable-auto-merge', 'disable-auto-merge')
  supported.push('revert', 'merge-stack', 'approve-workflows')
  if (host === 'github.com' && access.allowAutoMerge) {
    supported.push('enable-stack-auto-merge', 'disable-stack-auto-merge')
    if (access.canWrite) lifecycle.push('enable-stack-auto-merge', 'disable-stack-auto-merge')
  }

  const repositoryMethods: PrReviewCapabilities['mergeMethods'] = []
  if (access.allowMergeCommit) repositoryMethods.push('merge')
  if (access.allowSquashMerge) repositoryMethods.push('squash')
  if (access.allowRebaseMerge) repositoryMethods.push('rebase')
  const branchMethods = access.branchMergeMethods
  const allowed = branchMethods
    ? repositoryMethods.filter((method) => branchMethods.includes(method))
    : repositoryMethods
  const preferred = access.defaultMergeMethod
  const defaultMergeMethod = preferred && allowed.includes(preferred) ? preferred : allowed[0]

  const capabilities: PrReviewCapabilities = {
    diff: true,
    diffFileContents: true,
    inlineComments: true,
    threadReplies: true,
    threadResolution: true,
    reviewVerdicts: ['comment', 'approve', 'request-changes'],
    actions: supported,
    mergeMethods: allowed,
    reviewerRequests: true,
    reviewerCandidates: true,
    labelManagement: true,
    viewedFiles: true,
  }
  if (defaultMergeMethod) capabilities.defaultMergeMethod = defaultMergeMethod

  return {
    viewer: access.viewer,
    capabilities,
    viewerPermissions: {
      actions: lifecycle,
      reviewVerdicts: isAuthor ? ['comment'] : ['comment', 'approve', 'request-changes'],
      comment: true,
      resolveThreads: true,
      requestReviewers: access.canWrite,
      manageLabels: access.canWrite || access.canTriage,
      editPullRequest: access.canWrite || isAuthor,
    },
  }
}

const READY_MUTATION = `
  mutation($pullRequestId: ID!) {
    markPullRequestReadyForReview(input: { pullRequestId: $pullRequestId }) {
      pullRequest { isDraft state updatedAt }
    }
  }
`

const DRAFT_MUTATION = `
  mutation($pullRequestId: ID!) {
    convertPullRequestToDraft(input: { pullRequestId: $pullRequestId }) {
      pullRequest { isDraft state updatedAt }
    }
  }
`

export async function updateGithubPullRequestLifecycle(
  client: GitHubClient,
  repo: RepoRef,
  number: number,
  action: PrStateAction,
  expectedHeadSha: string,
  pullRequest: { headSha: string; nodeId: string; draft: boolean },
): Promise<PrLifecycleUpdate> {
  if (pullRequest.headSha !== expectedHeadSha) {
    throw new Error('This pull request changed. Refresh it before changing its state.')
  }

  if (action === 'close' || action === 'reopen') {
    const { data } = await client.rest.pulls.update({
      owner: repo.owner,
      repo: repo.repo,
      pull_number: number,
      state: action === 'close' ? 'closed' : 'open',
    })
    return {
      state: data.merged_at ? 'merged' : data.state === 'closed' ? 'closed' : 'open',
      draft: data.draft ?? pullRequest.draft,
      updatedAt: data.updated_at,
    }
  }

  const result = await client.graphql<{
    markPullRequestReadyForReview?: { pullRequest: GithubLifecycleResult }
    convertPullRequestToDraft?: { pullRequest: GithubLifecycleResult }
  }>(action === 'ready' ? READY_MUTATION : DRAFT_MUTATION, {
    pullRequestId: pullRequest.nodeId,
  })
  const updated = action === 'ready'
    ? result.markPullRequestReadyForReview?.pullRequest
    : result.convertPullRequestToDraft?.pullRequest
  if (!updated) throw new Error('GitHub did not return the updated pull request state.')
  const state: PrLifecycleUpdate['state'] = updated.state === 'MERGED'
    ? 'merged'
    : updated.state === 'CLOSED' ? 'closed' : 'open'
  return {
    state,
    draft: updated.isDraft,
    updatedAt: updated.updatedAt,
  }
}

interface GithubLifecycleResult {
  isDraft: boolean
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  updatedAt: string
}

export async function listGithubReviewerCandidates(
  client: GitHubClient,
  repo: RepoRef,
  number: number,
  author: string,
): Promise<PrReviewerCandidate[]> {
  const [collaborators, { data: requested }] = await Promise.all([
    client.rest.paginate(client.rest.repos.listCollaborators, {
      owner: repo.owner,
      repo: repo.repo,
      affiliation: 'all',
      per_page: 100,
    }),
    client.rest.pulls.listRequestedReviewers({ owner: repo.owner, repo: repo.repo, pull_number: number }),
  ])
  const users: PrReviewerCandidate[] = collaborators
    .filter((user) => user.login.toLowerCase() !== author.toLowerCase())
    .map((user) => ({ kind: 'user', login: user.login, avatarUrl: user.avatar_url }))
  const teams: PrReviewerCandidate[] = requested.teams.map((team) => ({
    kind: 'team',
    slug: team.slug,
    name: team.name ?? team.slug,
  }))
  return [...users, ...teams]
}

export type PrAutoMergeUpdate = Pick<PullRequest, 'state' | 'draft' | 'updatedAt' | 'autoMergeEnabled' | 'autoMergeMethod' | 'mergeQueue'>

interface GithubAutoMergeResult extends GithubLifecycleResult, GithubQueueFields {
  autoMergeRequest: { mergeMethod: 'MERGE' | 'SQUASH' | 'REBASE' } | null
}

const AUTO_MERGE_RESULT_FIELDS = `isDraft state updatedAt autoMergeRequest { mergeMethod } ${MERGE_QUEUE_FIELDS}`

const enableAutoMergeMutation = (includeStack: boolean) => `
  mutation($pullRequestId: ID!, $mergeMethod: PullRequestMergeMethod!, $expectedHeadOid: GitObjectID) {
    enablePullRequestAutoMerge(input: { pullRequestId: $pullRequestId, mergeMethod: $mergeMethod, expectedHeadOid: $expectedHeadOid${includeStack ? ', includeStack: true' : ''} }) {
      pullRequest { ${AUTO_MERGE_RESULT_FIELDS} }
    }
  }
`

const disableAutoMergeMutation = (includeStack: boolean) => `
  mutation($pullRequestId: ID!) {
    disablePullRequestAutoMerge(input: { pullRequestId: $pullRequestId${includeStack ? ', includeStack: true' : ''} }) {
      pullRequest { ${AUTO_MERGE_RESULT_FIELDS} }
    }
  }
`

const UPDATE_BRANCH_MUTATION = `
  mutation($pullRequestId: ID!, $expectedHeadOid: GitObjectID, $updateMethod: PullRequestBranchUpdateMethod) {
    updatePullRequestBranch(input: { pullRequestId: $pullRequestId, expectedHeadOid: $expectedHeadOid, updateMethod: $updateMethod }) {
      pullRequest { headRefOid }
    }
  }
`

export async function updateGithubPullRequestBranch(
  client: GitHubClient,
  pullRequestId: string,
  method: 'merge' | 'rebase',
  expectedHeadSha: string,
): Promise<void> {
  await client.graphql(UPDATE_BRANCH_MUTATION, {
    pullRequestId,
    expectedHeadOid: expectedHeadSha,
    updateMethod: method === 'rebase' ? 'REBASE' : 'MERGE',
  })
}

const REVERT_MUTATION = `
  mutation($pullRequestId: ID!) {
    revertPullRequest(input: { pullRequestId: $pullRequestId }) {
      revertPullRequest { number url }
    }
  }
`

const GITHUB_MERGE_METHOD = {
  merge: 'MERGE',
  squash: 'SQUASH',
  rebase: 'REBASE',
} as const satisfies { [Method in PrMergeMethod]: string }

export function githubAutoMergeMethod(method: string | null | undefined): PrMergeMethod | undefined {
  const lower = method?.toLowerCase()
  return lower === 'merge' || lower === 'squash' || lower === 'rebase' ? lower : undefined
}

function autoMergeUpdate(updated: GithubAutoMergeResult | undefined): PrAutoMergeUpdate {
  if (!updated) throw new Error('GitHub did not return the updated pull request state.')
  const autoMergeMethod = githubAutoMergeMethod(updated.autoMergeRequest?.mergeMethod)
  return {
    state: updated.state === 'MERGED' ? 'merged' : updated.state === 'CLOSED' ? 'closed' : 'open',
    draft: updated.isDraft,
    updatedAt: updated.updatedAt,
    mergeQueue: mergeQueueOf(updated),
    autoMergeEnabled: updated.autoMergeRequest !== null,
    autoMergeMethod,
  }
}

export async function setGithubMergeQueue(
  client: GitHubClient,
  pullRequestId: string,
  action: 'enqueue' | 'dequeue',
  expectedHeadSha: string,
): Promise<PrAutoMergeUpdate> {
  const fields = `mergeQueueEntry { pullRequest { ${AUTO_MERGE_RESULT_FIELDS} } }`
  const enqueue = action === 'enqueue'
  const result = await client.graphql<{ change: { mergeQueueEntry: { pullRequest: GithubAutoMergeResult } | null } }>(
    enqueue
      ? `mutation($pullRequestId: ID!, $expectedHeadOid: GitObjectID!) {
          change: enqueuePullRequest(input: { pullRequestId: $pullRequestId, expectedHeadOid: $expectedHeadOid }) { ${fields} }
        }`
      : `mutation($pullRequestId: ID!) {
          change: dequeuePullRequest(input: { id: $pullRequestId }) { ${fields} }
        }`,
    enqueue ? { pullRequestId, expectedHeadOid: expectedHeadSha } : { pullRequestId },
  )
  return autoMergeUpdate(result.change.mergeQueueEntry?.pullRequest)
}

export async function enableGithubAutoMerge(
  client: GitHubClient,
  pullRequestId: string,
  method: PrMergeMethod,
  expectedHeadSha: string,
  includeStack = false,
): Promise<PrAutoMergeUpdate> {
  const result = await client.graphql<{ enablePullRequestAutoMerge?: { pullRequest: GithubAutoMergeResult } }>(
    enableAutoMergeMutation(includeStack),
    { pullRequestId, mergeMethod: GITHUB_MERGE_METHOD[method], expectedHeadOid: expectedHeadSha },
  )
  return autoMergeUpdate(result.enablePullRequestAutoMerge?.pullRequest)
}

const IMMEDIATELY_MERGEABLE = new Set(['CLEAN', 'HAS_HOOKS', 'UNSTABLE'])

export async function mergeAgentPullRequest(
  client: GitHubClient, repo: RepoRef, pr: Pick<PullRequest, 'number' | 'headSha'>, method: PrMergeMethod, auto: boolean,
): Promise<PullRequest['state']> {
  interface MergePlan {
    id: string
    headRefOid: string
    isMergeQueueEnabled: boolean
    mergeStateStatus: string | null
  }
  const { repository } = await client.graphql<{ repository: { pullRequest: MergePlan | null } | null }>(`
    query AgentPullRequestMergePlan($owner: String!, $repo: String!, $number: Int!) {
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) { id headRefOid isMergeQueueEnabled mergeStateStatus }
      }
    }`, { owner: repo.owner, repo: repo.repo, number: pr.number })
  const plan = repository?.pullRequest
  if (!plan) throw new Error(`Pull request #${pr.number} is unavailable.`)
  if (plan.headRefOid !== pr.headSha) throw new Error(`The head is now ${plan.headRefOid}, not ${pr.headSha}. Review the new commits first.`)
  if (plan.isMergeQueueEnabled && IMMEDIATELY_MERGEABLE.has(plan.mergeStateStatus ?? '')) {
    return (await setGithubMergeQueue(client, plan.id, 'enqueue', pr.headSha)).state
  }
  if (plan.isMergeQueueEnabled || (auto && !IMMEDIATELY_MERGEABLE.has(plan.mergeStateStatus ?? ''))) {
    return (await enableGithubAutoMerge(client, plan.id, method, pr.headSha)).state
  }
  const { data } = await client.rest.pulls.merge({ owner: repo.owner, repo: repo.repo, pull_number: pr.number, merge_method: method, sha: pr.headSha })
  if (!data.merged) throw new Error(data.message || 'GitHub could not merge the pull request.')
  return 'merged'
}

export async function disableGithubAutoMerge(
  client: GitHubClient,
  pullRequestId: string,
  includeStack = false,
): Promise<PrAutoMergeUpdate> {
  const result = await client.graphql<{ disablePullRequestAutoMerge?: { pullRequest: GithubAutoMergeResult } }>(
    disableAutoMergeMutation(includeStack),
    { pullRequestId },
  )
  return autoMergeUpdate(result.disablePullRequestAutoMerge?.pullRequest)
}

export async function revertGithubPullRequest(
  client: GitHubClient,
  pullRequestId: string,
): Promise<PrRevertResult> {
  const result = await client.graphql<{ revertPullRequest?: { revertPullRequest: PrRevertResult | null } }>(
    REVERT_MUTATION,
    { pullRequestId },
  )
  const opened = result.revertPullRequest?.revertPullRequest
  if (!opened) throw new Error('GitHub did not return the revert pull request.')
  return { number: opened.number, url: opened.url }
}

export function githubWriteRefusal<E>(err: E, failure: string, hint: string): Error {
  if (err instanceof GitHubReauthRequiredError) return err
  const reason = err instanceof Error ? err.message.trim() : String(err)
  return new Error(`${failure}${reason ? `: ${reason.replace(/\.$/, '')}` : ''}. ${hint}`)
}

export const AUTO_MERGE_REFUSAL_HINT =
  'Check that this repository allows auto-merge, that you have write access, and that there is something left for it to wait on.'
