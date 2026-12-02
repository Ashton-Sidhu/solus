import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import * as runLocation from '@solus/workspace-ui/contexts/workspace/run-location'

const transpiler = new Bun.Transpiler({ loader: 'ts' })

// Background tasks live in the provider query. After a host restart no query is
// left, so a restored tab must not keep offering to stop tasks that are gone.
test.each([
  ['background', 'idle'],
  ['completed', 'completed'],
])('a restored %s tab with no live runtime settles to %s', async (restored, expected) => {
  const bootstrap = readFileSync(new URL('../../packages/workspace-ui/src/contexts/workspace/session-bootstrap.ts', import.meta.url), 'utf8')
  const hydration = transpiler.transformSync(bootstrap.slice(bootstrap.indexOf('async function hydrateTab(')))
  const location = runLocation.folderLocation({ serverId: 'local', path: '/repo' })
  const session = { id: 'stable', agentSessionId: 'thread', run: { provider: 'claude-code', location }, messages: [], loadingHistory: false, status: restored, rateLimitInfo: null }
  const context = {
    tabs: { tab: { sessionId: 'stable' } }, sessions: { byId: { stable: session } },
    settings: { activeAgent: 'claude-code' }, apiFor: () => ({
      describeSession: async () => ({ lineage: null, meta: null }),
      watchSession: async () => ({ runtime: null }),
    }),
    ctxFor: () => ({}), sessionFor: () => session,
    eventReducer: { rebuildAgentConversations() {}, holdEvents() {}, releaseEvents() {}, dropHeldEvents() {} }, lifecycle: { recomputeChangedFiles() {}, reconcileQueuedPrompts() {} },
    planStore: { hydrateAnnotations() {} }, applyWatchReply() {}, refreshThreadGoal() {},
    environment: { refreshEnvironment: async () => {} },
    issuesStore: { ensureSessionBinding: async () => {} },
  }
  const hydrate = new Function('afterPaint', 'sessionHistoryReader', 'loadRestoredSessionTranscript',
    'replaceHydratedMessages', 'startupTranscript', 'INITIAL_HISTORY_TURNS', 'isSessionBusyStatus',
    'serverConnections', 'runLocation', 'machineProjectPath', 'fitTranscriptToWatch',
    'seedCachedSessionTranscript', 'canReusePaintedPage',
    `const { runHost, checkoutPlace, checkoutGit, projectHome, runDirectoryName, homeHost } = runLocation;\n${hydration}\nreturn hydrateTab;`)(
    () => new Promise(() => {}), { hasPrefetched: () => true, consumeOrLoad: async () => ({ messages: [] }) },
    async () => ({ messages: [], planIds: [] }), () => {}, { markApplied() {} }, 200, () => false,
    { presenceOf: () => 'present' }, runLocation, () => null, async () => {},
    () => ({ page: null }), () => false)
  await hydrate(context, { tabId: 'tab', agentSessionId: 'thread', provider: 'claude-code', location })
  expect(session.status).toBe(expected)
})
