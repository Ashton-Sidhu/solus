import { beforeEach, expect, mock, test } from 'bun:test'

const atlassianRequests: { product: string; method: string; path: string; query: unknown }[] = []
mock.module('@solus/server/atlassian/api', () => ({
  connectedSite: async () => ({ cloudId: 'cloud-1', siteUrl: 'https://acme.atlassian.net' }),
  atlassianRequest: async (request: { product: string; method: string; path: string; query: unknown }) => {
    atlassianRequests.push({ product: request.product, method: request.method, path: request.path, query: request.query })
    return { ok: true }
  },
}))
const { hostConnections } = await import('@solus/server/apps/app-connections')

beforeEach(() => { atlassianRequests.length = 0 })

test('a number or a boolean in query is sent as its text', async () => {
  // WHY: apps write `maxResults: 100`; a URL takes text, so the request must not refuse a number.
  expect(await hostConnections.request('atlassian', { path: '/rest/api/3/search/jql', query: { maxResults: 100, validateQuery: true, jql: 'project = ENG' } })).toEqual({ ok: true })
  expect(atlassianRequests[0]?.query).toEqual({ maxResults: '100', validateQuery: 'true', jql: 'project = ENG' })
})

test('a request the tool does not take says what is wrong in one line', async () => {
  await expect(hostConnections.request('atlassian', { path: '/rest/api/3/search/jql', query: { filter: { nested: 1 } } }))
    .rejects.toThrow(/^This request is not one the request tool takes: .*query\.filter/)
})

test('a method in lower case, a list, and a null in query are what an app means', async () => {
  // WHY: apps write `method: 'get'` and `fields: ['summary', 'status']`; refusing them is a failure the user cannot fix.
  await hostConnections.request('atlassian', { method: 'get', path: '/rest/api/3/search/jql', query: { fields: ['summary', 'status'], nextPageToken: null } })
  expect(atlassianRequests[0]).toMatchObject({ method: 'GET', query: { fields: 'summary,status' } })
})

test('an Atlassian request goes to Jira', async () => {
  await hostConnections.request('atlassian', { method: 'post', path: '/rest/api/3/search/jql', body: { jql: 'project = ENG' } })
  await hostConnections.request('atlassian', { product: 'jira', path: '/rest/api/3/myself' })
  expect(atlassianRequests).toEqual([
    { product: 'jira', method: 'POST', path: '/rest/api/3/search/jql', query: undefined },
    { product: 'jira', method: 'GET', path: '/rest/api/3/myself', query: undefined },
  ])
})
