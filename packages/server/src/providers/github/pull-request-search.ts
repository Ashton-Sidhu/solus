import type { PrFilter, PrListPage, ProviderViewer, PullRequest, RepoRef } from '@solus/contracts/providers'
import { z } from 'zod'
import type { PrPageRequest, PriorityNumbers } from '../types'
import { githubFailureFacts, isGithubCredentialAccessFailure, type GitHubClient } from './octokit'
import { githubRateLimitOf } from './rate-limit'
import { isBackgroundWork } from './request-budget'
import { createLogger } from '../../logger'
import { randomUUID } from 'node:crypto'

import {
  GITHUB_REPOSITORY_FACTS_FIELDS,
  rememberGithubRepositoryFacts,
  rememberViewer,
  githubRepositorySettings,
  githubPullRequestAccessFor,
  githubPullRequestAccess,
  type GithubRepositoryFacts,
  type PullRequestAccess,
} from './pull-request-actions'
import { NEEDS_REVIEW_FIELDS, PARALLEL_ROW_FIELDS, toNeedsReviewPullRequest, type GqlNeedsReviewPullRequest } from './pull-request-rows'

const log = createLogger('main', 'github-pr-list')










export const ROWS_PER_PAGE = 100
const REPOSITORIES_PER_SEARCH = 100
const ROW_CONNECTIONS_PER_DOCUMENT = 8
const PARALLEL_REQUESTS = 4

type Cursor =
  | { kind: 'first' }
  | { kind: 'search'; before: string }
  | { kind: 'list'; after: string }

function decodeCursor(cursor: string | null): Cursor {
  if (cursor === null) return { kind: 'first' }
  if (cursor.startsWith('search:')) return { kind: 'search', before: cursor.slice('search:'.length) }
  if (cursor.startsWith('list:')) return { kind: 'list', after: cursor.slice('list:'.length) }
  throw new Error('The pull request list cursor is not valid.')
}

type Strategy = 'search' | 'listing' | 'repository-search'

interface Target {
  index: number
  repo: RepoRef
  page: number
  cursor: Cursor
  strategy: Strategy
}

interface GqlRowConnection {
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
  nodes: Array<GqlNeedsReviewPullRequest | null> | null
}

interface GqlRepository extends GithubRepositoryFacts {
  nameWithOwner: string
  pullRequests?: Partial<GqlRowConnection> & { totalCount?: number }
}

const answerSchema = z.record(z.string(), z.custom<GqlRepository | GqlRowConnection | null>())

const invalidSearchAnswerSchema = z.object({
  data: answerSchema,
  errors: z.array(z.object({ type: z.literal('INVALID'), path: z.array(z.union([z.string(), z.number()])).optional() })).nonempty(),
})

type Answer = z.infer<typeof answerSchema>

interface Slot {
  value?: GqlRepository | GqlRowConnection
}

const searchNames = new Map<string, string>()

const slugOf = (repo: RepoRef): string => `${repo.owner}/${repo.repo}`

function searchSlugOf(repo: RepoRef): string {
  return searchNames.get(slugOf(repo).toLowerCase()) ?? slugOf(repo)
}

function stateQualifier(state: NonNullable<PrFilter['state']>): string {
  return state === 'open' ? 'is:open' : state === 'closed' ? 'is:closed' : ''
}

function statesLiteral(state: NonNullable<PrFilter['state']>): string {
  if (state === 'open') return '[OPEN]'
  if (state === 'closed') return '[CLOSED, MERGED]'
  return '[OPEN, CLOSED, MERGED]'
}

export function pullRequestSearchQuery(
  slugs: string[],
  state: NonNullable<PrFilter['state']>,
  narrowing: { query?: string; author?: string; before?: string; extra?: string },
): string {
  return [
    'is:pr',
    stateQualifier(state),
    ...slugs.map((slug) => `repo:${slug}`),
    'sort:updated-desc',
    narrowing.before ? `updated:<=${narrowing.before}` : '',
    narrowing.author ? `author:${narrowing.author}` : '',
    narrowing.extra ?? '',
    narrowing.query?.trim() ?? '',
  ].filter(Boolean).join(' ')
}

interface Part {
  kind: 'list-search' | 'authored-search' | 'review-requested-search' | 'assigned-search' | 'facts' | 'listing'
  repositories: string[]
  field: (alias: string, rowsPerPage: number) => string
  variables: Array<{ name: string; type: string; value: string }>
}

const ROW_CONNECTION = `pageInfo { hasNextPage endCursor } nodes { ...NeedsReviewFields }`

const NUMBER_CONNECTION = `pageInfo { hasNextPage } nodes { ... on PullRequest { number baseRepository { nameWithOwner } } }`

function searchPart(
  query: string,
  repositories: string[],
  kind: Extract<Part['kind'], `${string}-search`> = 'list-search',
  connection = ROW_CONNECTION,
): Part {
  return {
    kind,
    repositories,
    field: (alias, rowsPerPage) => `${alias}: search(query: $${alias}q, type: ISSUE, first: ${rowsPerPage}) { ${connection} }`,
    variables: [{ name: 'q', type: 'String!', value: query }],
  }
}

function factsPart(repo: RepoRef, countStates: string | null): Part {
  const count = countStates ? `pullRequests(states: ${countStates}) { totalCount }` : ''
  return {
    kind: 'facts',
    repositories: [slugOf(repo)],
    field: (alias) => `${alias}: repository(owner: $${alias}o, name: $${alias}n) {
      nameWithOwner ${GITHUB_REPOSITORY_FACTS_FIELDS} ${count}
    }`,
    variables: [{ name: 'o', type: 'String!', value: repo.owner }, { name: 'n', type: 'String!', value: repo.repo }],
  }
}

function listingPart(repo: RepoRef, state: NonNullable<PrFilter['state']>, after: string | null, head: string | undefined, includeFacts = true): Part {
  const variables: Part['variables'] = [
    { name: 'o', type: 'String!', value: repo.owner },
    { name: 'n', type: 'String!', value: repo.repo },
  ]
  if (after) variables.push({ name: 'a', type: 'String', value: after })
  if (head) variables.push({ name: 'h', type: 'String', value: head })
  return {
    kind: 'listing',
    repositories: [slugOf(repo)],
    field: (alias, rowsPerPage) => `${alias}: repository(owner: $${alias}o, name: $${alias}n) {
      nameWithOwner ${includeFacts ? GITHUB_REPOSITORY_FACTS_FIELDS : ''}
      pullRequests(first: ${rowsPerPage}, states: ${statesLiteral(state)}${after ? `, after: $${alias}a` : ''}${head ? `, headRefName: $${alias}h` : ''}, orderBy: { field: UPDATED_AT, direction: DESC }) {
        ${ROW_CONNECTION}
      }
    }`,
    variables,
  }
}

function documentOf(parts: Part[], rowsPerPage: number, parallelFragment?: string, includeViewer = false) {
  const declarations: string[] = []
  const variables: { [name: string]: string } = {}
  const fields = parts.map((part, index) => {
    const alias = `p${index}`
    for (const variable of part.variables) {
      declarations.push(`$${alias}${variable.name}: ${variable.type}`)
      variables[`${alias}${variable.name}`] = variable.value
    }
    return part.field(alias, rowsPerPage)
  })
  return {
    query: `
      query PrListPages(${declarations.join(', ')}) {
        ${includeViewer ? 'viewer { login avatarUrl }' : ''}
        ${fields.join('\n')}
      }
      ${fields.some((field) => field.includes('...NeedsReviewFields')) ? parallelFragment ?? NEEDS_REVIEW_FIELDS : ''}
    `,
    variables,
  }
}

const overloadedRequestSchema = z.object({
  status: z.union([z.literal(502), z.literal(503), z.literal(504)]),
})
const exhaustedQuerySchema = z.object({
  errors: z.array(z.object({ type: z.string() })),
})

async function readAnswer(
  client: GitHubClient,
  parts: Part[],
  rowsPerPage = ROWS_PER_PAGE,
  readId = randomUUID(),
  parentRequestId: string | null = null,
): Promise<Slot[]> {
  const { query, variables } = documentOf(parts, rowsPerPage)
  const requestId = randomUUID()
  const requestLog = log.child({
    readId, requestId, parentRequestId,
    source: client.credential.source,
    repositories: [...new Set(parts.flatMap((part) => part.repositories))],
    rowsPerPage,
    partCount: parts.length,
    parts: parts.map((part) => part.kind),
    rowConnections: parts.filter((part) => part.kind !== 'facts').length,
    queryBytes: Buffer.byteLength(query),
  })
  const startedAt = performance.now()
  requestLog.info('github_pr_list_request_started')
  let answer: Answer
  try {
    answer = answerSchema.parse(await client.graphql(query, variables))
    requestLog.info('github_pr_list_request_completed', { durationMs: Math.round(performance.now() - startedAt) })
  } catch (error) {
    requestLog.warn('github_pr_list_request_failed', {
      durationMs: Math.round(performance.now() - startedAt),
      ...githubFailureFacts(error),
      errorName: error instanceof Error ? error.name : null,
    })
    const partial = invalidSearchAnswerSchema.safeParse(error)
    if (!partial.success) {
      const exhausted = exhaustedQuerySchema.safeParse(error)
      const overloaded = overloadedRequestSchema.safeParse(error).success
        || (exhausted.success && exhausted.data.errors.length > 0 && exhausted.data.errors.every(({ type }) =>
          type === 'MAX_NODE_LIMIT_EXCEEDED' || type === 'RESOURCE_LIMITS_EXCEEDED' || type === 'TIMEOUT'))
      if (!overloaded) throw error
      if (rowsPerPage > 25) {
        const nextRowsPerPage = rowsPerPage > 50 ? 50 : 25
        requestLog.info('github_pr_list_request_reduced', { nextRowsPerPage })
        return readAnswer(client, parts, nextRowsPerPage, readId, requestId)
      }
      if (parts.length <= 1) {
        requestLog.warn('github_pr_list_retries_exhausted')
        throw error
      }
      const middle = Math.ceil(parts.length / 2)
      requestLog.info('github_pr_list_request_split', { leftParts: middle, rightParts: parts.length - middle })
      const left = await readAnswer(client, parts.slice(0, middle), rowsPerPage, readId, requestId)
      const right = await readAnswer(client, parts.slice(middle), rowsPerPage, readId, requestId)
      return [...left, ...right]
    }
    const failed = new Set(partial.data.errors.map((failure) => failure.path?.[0]))
    if (failed.has(undefined)) throw error
    answer = Object.fromEntries(Object.entries(partial.data.data).filter(([alias]) => !failed.has(alias)))
  }
  return parts.map((_part, index) => {
    const value = answer[`p${index}`]
    return value ? { value } : {}
  })
}

function repositoryOf(answer: Slot | undefined): GqlRepository | null {
  const value = answer?.value
  return value && 'nameWithOwner' in value ? value : null
}

function connectionOf(answer: Slot | undefined): GqlRowConnection | null {
  const value = answer?.value
  if (!value) return null
  if ('nameWithOwner' in value) {
    const rows = value.pullRequests
    return rows?.pageInfo ? { pageInfo: rows.pageInfo, nodes: rows.nodes ?? [] } : null
  }
  return value
}

function pullRequestNodes(connection: GqlRowConnection): GqlNeedsReviewPullRequest[] {
  return (connection.nodes ?? []).flatMap((node) => node?.number ? [node] : [])
}

type AccessFor = (repo: RepoRef, author: string) => Promise<PullRequestAccess>

async function rowsFor(nodes: GqlNeedsReviewPullRequest[], repo: RepoRef, accessFor: AccessFor): Promise<PullRequest[]> {
  return Promise.all(nodes.map(async (node) => toNeedsReviewPullRequest(node, repo, await accessFor(repo, node.author?.login ?? ''))))
}

interface Block {
  parts: Part[]
  repositories: number
  connections: number
  settle: (answers: Slot[], outcome: RoundOutcome) => Promise<void>
}

interface RoundOutcome {
  pages: Map<number, PrListPage>
  retry: Target[]
}

interface Request {
  filter: PrFilter | undefined
  state: NonNullable<PrFilter['state']>
  isRetry: boolean
}

function isUnsearched(filter: PrFilter | undefined): boolean {
  return !filter?.query?.trim() && !filter?.author && !filter?.head
}

function searchBlock(targets: Target[], request: Request, client: GitHubClient, accessFor: AccessFor): Block {
  const cursor = targets[0].cursor
  const before = cursor.kind === 'search' ? cursor.before : undefined
  const isFirstUnsearched = cursor.kind === 'first' && isUnsearched(request.filter)
  const slugs = targets.map((target) => searchSlugOf(target.repo))
  const parts = [searchPart(pullRequestSearchQuery(slugs, request.state, {
    query: request.filter?.query,
    author: request.filter?.author,
    before,
  }), slugs)]
  const countStates = isFirstUnsearched ? statesLiteral(request.state) : null
  for (const target of targets) parts.push(factsPart(target.repo, countStates))

  return {
    parts,
    repositories: targets.length,
    connections: 1,
    settle: async (answers, outcome) => {
      const facts = targets.map((_target, index) => repositoryOf(answers[1 + index]))
      const rows = connectionOf(answers[0])
      let renamed = false
      const byRepository = new Map<string, number>()
      targets.forEach((target, index) => {
        const repository = facts[index]
        if (!repository) return
        rememberGithubRepositoryFacts(client, target.repo, repository)
        if (repository.nameWithOwner.toLowerCase() !== slugs[index].toLowerCase()) {
          searchNames.set(slugOf(target.repo).toLowerCase(), repository.nameWithOwner)
          renamed = true
        }
        byRepository.set(repository.nameWithOwner.toLowerCase(), index)
      })
      const visible = targets.filter((_target, index) => facts[index])
      if (!rows) {
        for (const target of visible) {
          outcome.retry.push({ ...target, strategy: renamed && !request.isRetry ? 'search' : soloStrategy(target, request) })
        }
        return
      }
      const split = groupBy(pullRequestNodes(rows), byRepository)
      const nodes = pullRequestNodes(rows)
      const boundary = nodes.at(-1)?.updatedAt
      const hasMore = rows.pageInfo.hasNextPage && !!boundary

      await Promise.all(targets.map(async (target, index) => {
        const repository = facts[index]
        if (!repository) return
        const found = split.get(index) ?? []
        const total = repository.pullRequests?.totalCount
        if (isFirstUnsearched && !rows.pageInfo.hasNextPage && total !== undefined && found.length < total && !request.isRetry) {
          outcome.retry.push({ ...target, strategy: 'listing' })
          return
        }
        const page: PrListPage = { items: await rowsFor(found, target.repo, accessFor), page: target.page, hasMore }
        if (hasMore) page.cursor = `search:${boundary}`
        outcome.pages.set(target.index, page)
      }))
    },
  }
}

function soloStrategy(target: Target, request: Request): Strategy {
  if (request.filter?.head) return 'listing'
  if (target.cursor.kind === 'search' || !isUnsearched(request.filter)) return 'repository-search'
  return 'listing'
}

function groupBy(nodes: GqlNeedsReviewPullRequest[], byRepository: Map<string, number>): Map<number, GqlNeedsReviewPullRequest[]> {
  const groups = new Map<number, GqlNeedsReviewPullRequest[]>()
  for (const node of nodes) {
    const index = byRepository.get(node.baseRepository?.nameWithOwner.toLowerCase() ?? '')
    if (index === undefined) continue
    const group = groups.get(index) ?? []
    group.push(node)
    groups.set(index, group)
  }
  return groups
}

function listingBlock(target: Target, request: Request, client: GitHubClient, accessFor: AccessFor): Block {
  const after = target.cursor.kind === 'list' ? target.cursor.after : null
  return {
    parts: [listingPart(target.repo, request.state, after, request.filter?.head)],
    repositories: 1,
    connections: 1,
    settle: async ([answer], outcome) => {
      const repository = repositoryOf(answer)
      const rows = connectionOf(answer)
      if (!repository || !rows) return
      rememberGithubRepositoryFacts(client, target.repo, repository)
      const page: PrListPage = {
        items: await rowsFor(pullRequestNodes(rows), target.repo, accessFor),
        page: target.page,
        hasMore: rows.pageInfo.hasNextPage && !!rows.pageInfo.endCursor,
      }
      if (page.hasMore) page.cursor = `list:${rows.pageInfo.endCursor}`
      outcome.pages.set(target.index, page)
    },
  }
}

function blocksOf(targets: Target[], request: Request, client: GitHubClient, accessFor: AccessFor): Block[] {
  const blocks: Block[] = []
  const bySearchPlace = new Map<string, Target[]>()
  for (const target of targets) {
    if (target.strategy === 'listing') blocks.push(listingBlock(target, request, client, accessFor))
    else if (target.strategy === 'repository-search') blocks.push(searchBlock([target], request, client, accessFor))
    else {
      const place = target.cursor.kind === 'search' ? target.cursor.before : ''
      const group = bySearchPlace.get(place) ?? []
      group.push(target)
      bySearchPlace.set(place, group)
    }
  }
  for (const group of bySearchPlace.values()) {
    for (let start = 0; start < group.length; start += REPOSITORIES_PER_SEARCH) {
      blocks.push(searchBlock(group.slice(start, start + REPOSITORIES_PER_SEARCH), request, client, accessFor))
    }
  }
  return blocks
}

function documentsOf(blocks: Block[]): Block[][] {
  const documents: Block[][] = []
  let current: Block[] = []
  let repositories = 0
  let connections = 0
  for (const block of blocks) {
    if (current.length > 0 && (repositories + block.repositories > REPOSITORIES_PER_SEARCH || connections + block.connections > ROW_CONNECTIONS_PER_DOCUMENT)) {
      documents.push(current)
      current = []
      repositories = 0
      connections = 0
    }
    current.push(block)
    repositories += block.repositories
    connections += block.connections
  }
  if (current.length > 0) documents.push(current)
  return documents
}

async function readRound(targets: Target[], request: Request, client: GitHubClient, accessFor: AccessFor): Promise<RoundOutcome> {
  const outcome: RoundOutcome = { pages: new Map(), retry: [] }
  const documents = documentsOf(blocksOf(targets, request, client, accessFor))
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < documents.length) {
      const blocks = documents[next++]
      const answers = await readAnswer(client, blocks.flatMap((block) => block.parts))
      let offset = 0
      for (const block of blocks) {
        await block.settle(answers.slice(offset, offset + block.parts.length), outcome)
        offset += block.parts.length
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL_REQUESTS, documents.length) }, worker))
  return outcome
}

export function canReadOpenInbox(requests: PrPageRequest[], filter: PrFilter | undefined): boolean {
  return !isBackgroundWork() && requests.length > 0 && requests.length <= 4 &&
    (filter?.state ?? 'open') === 'open' && isUnsearched(filter) &&
    requests.every((request) => request.page === 1 && request.cursor === null)
}

type InboxAnswer = { viewer: ProviderViewer; [key: `p${number}`]: GqlRepository | null }

function sameRevision(row: GqlNeedsReviewPullRequest, other: GqlNeedsReviewPullRequest): boolean {
  return row.number === other.number && row.headRefOid === other.headRefOid &&
    row.baseRefOid === other.baseRefOid && row.updatedAt === other.updatedAt
}

function inboxPage(documents: InboxAnswer[], repo: RepoRef, index: number): PrListPage | null {
  const repositories = documents.map((document) => document[`p${index}`])
  const first = repositories[0]
  const page = first?.pullRequests?.pageInfo
  if (!first || !page || repositories.some((source) => source?.nameWithOwner !== first.nameWithOwner)) return null
  const rows = repositories.map((source) => source?.pullRequests?.nodes ?? [])
  if (rows.some((group) => group.length !== rows[0].length)) return null
  const settings = githubRepositorySettings(first)
  const items: PullRequest[] = []
  for (const [i, row] of rows[0].entries()) {
    const review = rows[1][i]
    const checks = rows[2][i]
    if (!row || !review || !checks || !sameRevision(row, review) || !sameRevision(row, checks)) return null
    const access = githubPullRequestAccess({
      ...settings, viewer: documents[0].viewer.login, author: row.author?.login ?? '',
    }, repo.host)
    items.push(toNeedsReviewPullRequest({ ...row, ...review, ...checks }, repo, access))
  }
  const result: PrListPage = { items, page: 1, hasMore: !!(page.hasNextPage && page.endCursor) }
  if (result.hasMore) result.cursor = `list:${page.endCursor}`
  return result
}

// Keep one page's row budget across repositories. A push or reorder between
// documents must fall back to a single read, never mix two revisions.
async function fetchOpenInbox(client: GitHubClient, requests: PrPageRequest[]) {
  const started = performance.now()
  const documents = await Promise.all(PARALLEL_ROW_FIELDS.map((fragment, index) => {
    const withAccess = index === 0
    const parts = requests.map(({ repo }) => listingPart(repo, 'open', null, undefined, withAccess))
    const { query, variables } = documentOf(parts, Math.floor(ROWS_PER_PAGE / parts.length), fragment, withAccess)
    return client.graphql<InboxAnswer>(query, variables)
  }))
  const viewer = documents[0].viewer
  const pages = requests.map(({ repo }, index) => {
    const facts = documents[0][`p${index}`]
    if (facts) rememberGithubRepositoryFacts(client, repo, facts)
    return inboxPage(documents, repo, index)
  })
  rememberViewer(client, viewer)
  log.info('github_pr_inbox_completed', {
    durationMs: Math.round(performance.now() - started),
    repositories: requests.length,
    rows: pages.reduce((count, page) => count + (page?.items.length ?? 0), 0),
    inconsistent: pages.filter((page) => !page).length,
  })
  if (pages.some((page) => !page)) {
    const consistent = await readPullRequestPages(client, requests, { state: 'open' }, (repo, author) =>
      githubPullRequestAccessFor(client, repo, viewer.login, author))
    return { viewer: viewer.login, pages: consistent }
  }
  return { viewer: viewer.login, pages }
}

const inboxReads = new WeakMap<GitHubClient, Map<string, ReturnType<typeof fetchOpenInbox>>>()

function sharedInboxRead(client: GitHubClient, requests: PrPageRequest[]) {
  const reads = inboxReads.get(client) ?? new Map<string, ReturnType<typeof fetchOpenInbox>>()
  inboxReads.set(client, reads)
  const key = JSON.stringify(requests.map(({ repo }) => [repo.host, repo.owner, repo.repo]))
  const pending = reads.get(key)
  if (pending) return pending
  const read = fetchOpenInbox(client, requests).finally(() => reads.delete(key))
  reads.set(key, read)
  return read
}

export async function readOpenInbox(client: GitHubClient, requests: PrPageRequest[]) {
  try {
    return await sharedInboxRead(client, requests)
  } catch (error) {
    if (githubRateLimitOf(error) || isGithubCredentialAccessFailure(error)) throw error
    log.warn('github_pr_inbox_failed', githubFailureFacts(error))
    return null
  }
}

export async function readPullRequestPages(
  client: GitHubClient,
  requests: PrPageRequest[],
  filter: PrFilter | undefined,
  accessFor: AccessFor,
): Promise<Array<PrListPage | null>> {
  const request: Request = { filter, state: filter?.state ?? 'open', isRetry: false }
  const targets: Target[] = requests.map((entry, index) => {
    const cursor = decodeCursor(entry.cursor)
    const direct = requests.length === 1 && cursor.kind === 'first' && isUnsearched(filter)
    const strategy: Strategy = direct || filter?.head || cursor.kind === 'list' ? 'listing' : 'search'
    return { index, repo: entry.repo, page: entry.page, cursor, strategy }
  })
  const first = await readRound(targets, request, client, accessFor)
  const pages = first.pages
  if (first.retry.length > 0) {
    const second = await readRound(first.retry, { ...request, isRetry: true }, client, accessFor)
    for (const [index, page] of second.pages) pages.set(index, page)
  }
  return targets.map((target) => pages.get(target.index) ?? null)
}

function numbersOf(connection: GqlRowConnection, repository: string): number[] {
  return pullRequestNodes(connection)
    .filter((node) => node.baseRepository?.nameWithOwner.toLowerCase() === repository)
    .map((node) => node.number)
}

export async function readPriorityNumbers(
  client: GitHubClient,
  repos: RepoRef[],
  state: NonNullable<PrFilter['state']>,
  viewer: string,
): Promise<Array<PriorityNumbers | null>> {
  const answers: Array<PriorityNumbers | null> = repos.map(() => null)
  const starts = Array.from({ length: Math.ceil(repos.length / REPOSITORIES_PER_SEARCH) }, (_start, index) => index * REPOSITORIES_PER_SEARCH)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < starts.length) {
      const start = starts[next++]
      const slugs = repos.slice(start, start + REPOSITORIES_PER_SEARCH).map(searchSlugOf)
      const search = (searchState: NonNullable<PrFilter['state']>, extra: string, kind: Extract<Part['kind'], `${string}-search`>) =>
        searchPart(pullRequestSearchQuery(slugs, searchState, { extra }), slugs, kind, NUMBER_CONNECTION)
      const withReviewSearches = state !== 'closed'
      const [authoredAnswer, requestedAnswer, assignedAnswer] = await readAnswer(client, [
        search(state, `author:${viewer}`, 'authored-search'),
        ...(withReviewSearches ? [
          search('open', `review-requested:${viewer}`, 'review-requested-search'),
          search('open', `assignee:${viewer}`, 'assigned-search'),
        ] : []),
      ])
      const authored = connectionOf(authoredAnswer)
      if (!authored) continue
      const requested = connectionOf(requestedAnswer)
      const assigned = connectionOf(assignedAnswer)
      const isReviewWhole = requested && assigned && !requested.pageInfo.hasNextPage && !assigned.pageInfo.hasNextPage
      slugs.forEach((slug, index) => {
        const repository = slug.toLowerCase()
        answers[start + index] = {
          authored: { numbers: numbersOf(authored, repository), hasMore: authored.pageInfo.hasNextPage },
          needsReview: isReviewWhole ? [...numbersOf(requested, repository), ...numbersOf(assigned, repository)] : null,
        }
      })
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL_REQUESTS, starts.length) }, worker))
  return answers
}
