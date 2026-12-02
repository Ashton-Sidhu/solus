import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { OrganizationInsightsResult } from '@solus/contracts/host-api'
import {
  organizationInsightsPageRequestSchema,
  type OrganizationInsightsFilter,
  type OrganizationInsightsPage,
  type OrganizationInsightsPageRequest,
  type OrganizationInsightsSummary,
  type OrganizationInsightsTrace,
} from '@solus/contracts/organization-insights'
import type { AccountResponse } from '@solus/contracts/uplink'
import { organizationInsightsRequests, type OrganizationInsightsRequests } from '@solus/client-core/organization-insights-requests'
import { insightsOrganizations } from '@solus/workspace-ui/components/insights/lib/organization-insights'

// Insights in an organization's scope: every member of an organization gets it, and
// Solus Cloud decides which turns each one sees. The page says why when it cannot
// show them — signed out, not a member, Solus Cloud unreachable — instead of a
// spinner that never ends or an empty list that lies.

mock.module('@solus/client-core/local-api', () => ({ localApi: {} }))

// The store is a `.svelte.ts` module; outside the compiler `$state` is the value itself.
const globals = globalThis as unknown as { $state?: unknown }
let previousState: unknown
beforeEach(() => {
  previousState = globals.$state
  const state = <T>(value: T) => value
  globals.$state = Object.assign(state, { raw: state, snapshot: <T>(value: T) => structuredClone(value) })
})
afterEach(() => {
  if (previousState === undefined) delete globals.$state
  else globals.$state = previousState
})

const NOW = Date.UTC(2026, 11, 1, 15, 0)

function summary(totalRows: number): OrganizationInsightsSummary {
  return {
    totalRows,
    statusCounts: { ok: totalRows, error: 0, interrupted: 0 },
    stats: { counted: totalRows, failed: 0, failureRate: 0, totalCostUsd: null, p50DurationMs: null, p95DurationMs: null },
    volume: [],
    hosts: [],
    users: [],
  }
}

const PAGE: OrganizationInsightsPage = { rows: [], pageIndex: 0, pageSize: 25 }

const TRACE: OrganizationInsightsTrace = {
  turn: {
    traceId: 't1', sessionId: null, startedAt: NOW, durationMs: 10, status: 'ok', model: null, provider: null, origin: null,
    promptSource: null, prompt: 'Fix it', taskTitle: null, costUsd: null, inputTokens: null, outputTokens: null,
    toolCallCount: null, hostId: 'h1', hostname: null, userEmail: null,
  },
  trace: { traceId: 't1', spans: [], logEvents: [], providerWaitMs: null, gapSegments: [] },
}

interface Calls {
  summaries: OrganizationInsightsFilter[]
  pages: OrganizationInsightsPageRequest[]
  traces: number
}

function requestsAnswering(
  answer: () => OrganizationInsightsResult<OrganizationInsightsSummary> | Promise<OrganizationInsightsResult<OrganizationInsightsSummary>>,
  trace: OrganizationInsightsResult<OrganizationInsightsTrace> = { kind: 'ok', value: TRACE },
): { requests: OrganizationInsightsRequests; calls: Calls } {
  const calls: Calls = { summaries: [], pages: [], traces: 0 }
  return {
    calls,
    requests: {
      organizationInsightsSummary: async (_organizationId, request) => {
        calls.summaries.push(request)
        return answer()
      },
      organizationInsightsTurns: async (_organizationId, request) => {
        calls.pages.push(request)
        return { kind: 'ok', value: PAGE }
      },
      organizationInsightsTrace: async () => {
        calls.traces += 1
        return trace
      },
    },
  }
}

async function storeWith(requests: OrganizationInsightsRequests | null, account: AccountResponse | null = null) {
  const { OrganizationInsightsStore } = await import('@solus/workspace-ui/components/insights/organization-insights.store.svelte')
  return new OrganizationInsightsStore({
    requests: () => requests,
    readAccount: () => Promise.resolve(account),
    now: () => NOW,
    searchDelayMs: 0,
  })
}

function account(roles: Array<['acme' | 'lumen' | 'other', 'owner' | 'member']>): AccountResponse {
  const hostRules = { allowCloudHosts: true, allowPersonalHosts: true, defaultPackages: [], defaultSetupScript: null }
  return {
    organizations: roles.map(([organizationId, role]) => ({ organizationId, name: organizationId, role, mayCreateManagedHost: false, hostRules })),
  } as unknown as AccountResponse
}

describe('which organizations the scope switch offers', () => {
  test('every organization the person belongs to, whatever their role', async () => {
    // WHY: a member sees their own turns; the role only changes what the scope shows.
    const store = await storeWith(null, account([['acme', 'owner'], ['lumen', 'member'], ['other', 'owner']]))
    await store.loadOrganizations()
    expect(store.organizations?.map((organization) => organization.organizationId)).toEqual(['acme', 'lumen', 'other'])
    expect(insightsOrganizations(null)).toEqual([])
  })
})

describe('the organization view', () => {
  test('a read shows the summary and the page, asked over one resolved window', async () => {
    const { requests, calls } = requestsAnswering(() => ({ kind: 'ok', value: summary(3) }))
    const store = await storeWith(requests)
    await store.open('acme')
    expect(store.status).toBe('ready')
    expect(store.summary?.totalRows).toBe(3)
    // The chart and the table describe the same turns: one window for both reads.
    expect(calls.summaries[0]?.from).toBe(calls.pages[0]?.from)
    expect(calls.summaries[0]?.to).toBe(NOW)
    // The request is one the cloud accepts.
    expect(organizationInsightsPageRequestSchema.safeParse(calls.pages[0]).success).toBe(true)
  })

  test('an empty window is ready with no turns, not an error', async () => {
    const { requests } = requestsAnswering(() => ({ kind: 'ok', value: summary(0) }))
    const store = await storeWith(requests)
    await store.open('acme')
    expect(store.status).toBe('ready')
    expect(store.summary?.totalRows).toBe(0)
  })

  test('no account on this client is signed out', async () => {
    const store = await storeWith(null)
    await store.open('acme')
    expect(store.status).toBe('signed-out')
  })

  test('a person who is no longer a member is told so, and sees no turns', async () => {
    let answer: OrganizationInsightsResult<OrganizationInsightsSummary> = { kind: 'ok', value: summary(2) }
    const { requests } = requestsAnswering(() => answer)
    const store = await storeWith(requests)
    await store.open('acme')
    answer = { kind: 'forbidden' }
    await store.refresh()
    expect(store.status).toBe('forbidden')
    expect(store.errorMessage).toContain('not a member')
    expect(store.summary).toBeNull()
  })

  test('offline keeps the last answer under its notice', async () => {
    let answer: OrganizationInsightsResult<OrganizationInsightsSummary> = { kind: 'ok', value: summary(5) }
    const { requests } = requestsAnswering(() => answer)
    const store = await storeWith(requests)
    await store.open('acme')
    answer = { kind: 'offline' }
    await store.refresh()
    expect(store.status).toBe('offline')
    expect(store.summary?.totalRows).toBe(5)
  })

  test('an error says what Solus Cloud said', async () => {
    const { requests } = requestsAnswering(() => ({ kind: 'error', code: 'invalid_request', message: 'to must be after from' }))
    const store = await storeWith(requests)
    await store.open('acme')
    expect(store.status).toBe('error')
    expect(store.errorMessage).toBe('to must be after from')
  })

  test('an answer to an older filter never replaces a newer one', async () => {
    const pending: Array<(value: OrganizationInsightsResult<OrganizationInsightsSummary>) => void> = []
    const { requests } = requestsAnswering(() => new Promise((resolve) => pending.push(resolve)))
    const store = await storeWith(requests)
    const first = store.open('acme')
    const second = store.setStatusFilter('error')
    pending[1]!({ kind: 'ok', value: summary(1) })
    await second
    pending[0]!({ kind: 'ok', value: summary(99) })
    await first
    expect(store.summary?.totalRows).toBe(1)
  })

  test('a filter goes to both reads and starts the list over', async () => {
    const { requests, calls } = requestsAnswering(() => ({ kind: 'ok', value: summary(80) }))
    const store = await storeWith(requests)
    await store.open('acme')
    await store.setPage(1)
    await store.setMember('u_ada')
    expect(calls.summaries.at(-1)?.userId).toBe('u_ada')
    expect(calls.pages.at(-1)).toMatchObject({ userId: 'u_ada', pageIndex: 0 })
  })

  test('another organization starts from its own default view', async () => {
    const { requests, calls } = requestsAnswering(() => ({ kind: 'ok', value: summary(1) }))
    const store = await storeWith(requests)
    await store.open('acme')
    await store.setHost('h1')
    await store.open('lumen')
    expect(store.hostId).toBeNull()
    expect(calls.pages.at(-1)?.hostId).toBeUndefined()
  })

  test('a sort reads the page again, from its first page, in the cloud’s words', async () => {
    const { requests, calls } = requestsAnswering(() => ({ kind: 'ok', value: summary(80) }))
    const store = await storeWith(requests)
    await store.open('acme')
    await store.setPage(2)
    const summaries = calls.summaries.length
    await store.setSort({ key: 'costUsd', dir: 'asc' })
    expect(calls.pages.at(-1)).toMatchObject({ sortField: 'cost_usd', sortDir: 'asc', pageIndex: 0 })
    expect(calls.summaries).toHaveLength(summaries)
  })

  test('a turn read once is kept; a refused one says why', async () => {
    const { requests, calls } = requestsAnswering(() => ({ kind: 'ok', value: summary(1) }))
    const store = await storeWith(requests)
    await store.open('acme')
    await store.readTrace('h1', 't1')
    await store.readTrace('h1', 't1')
    expect(calls.traces).toBe(1)
    expect(store.traceFor('h1', 't1')?.status).toBe('ready')

    const refused = requestsAnswering(() => ({ kind: 'ok', value: summary(1) }), { kind: 'forbidden' })
    const other = await storeWith(refused.requests)
    await other.open('acme')
    await other.readTrace('h1', 't1')
    // A turn the member may not see answers as one that is not there.
    expect(other.traceFor('h1', 't1')).toMatchObject({ status: 'failed', message: expect.stringContaining('not one you can see') })
  })
})

describe('the account calls', () => {
  const answering = (response: Response | null | 'signed-out') => organizationInsightsRequests(async () => response)
  const request = { from: 0, to: 1 }

  test('a status means the same thing on every client', async () => {
    expect((await answering('signed-out').organizationInsightsSummary('acme', request)).kind).toBe('signed-out')
    expect((await answering(null).organizationInsightsSummary('acme', request)).kind).toBe('offline')
    expect((await answering(new Response('{}', { status: 401 })).organizationInsightsSummary('acme', request)).kind).toBe('signed-out')
    expect((await answering(new Response('{}', { status: 403 })).organizationInsightsSummary('acme', request)).kind).toBe('forbidden')
    expect((await answering(new Response('{}', { status: 404 })).organizationInsightsSummary('acme', request)).kind).toBe('forbidden')
    expect(await answering(new Response('{"rows":"no"}')).organizationInsightsSummary('acme', request)).toEqual({ kind: 'error', code: 'invalid_response', message: null })
  })

  test('a filter not in force is not sent', async () => {
    let sent = ''
    await organizationInsightsRequests(async (path) => {
      sent = path
      return null
    }).organizationInsightsTurns('a/b', { from: 1, to: 2, pageIndex: 0, pageSize: 50, search: undefined, sortField: 'started_at', sortDir: 'desc' })
    expect(sent).toBe('/v1/orgs/a%2Fb/insights/turns?from=1&to=2&pageIndex=0&pageSize=50&sortField=started_at&sortDir=desc')
  })
})
