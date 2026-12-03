import { describe, expect, test } from 'bun:test'
import { getStartedItems, hasSignedInAgentOn, type GetStartedFacts } from '@solus/workspace-ui/components/onboarding/lib/get-started'

// The "Get started" list on a cloud account's new-tab home (docs/plans/cloud-onboarding.md §3.7):
// what onboarding asked and the person skipped, read as live facts.

const DONE: GetStartedFacts = { hasMachine: true, hasSignedInAgent: true, githubConnected: true, hasProject: true }
const ids = (facts: Partial<GetStartedFacts>) => getStartedItems({ ...DONE, ...facts }).map((item) => item.id)

describe('the Get started list', () => {
  test('a set-up account sees nothing', () => {
    expect(getStartedItems(DONE)).toEqual([])
  })

  test('everything skipped reads in onboarding order, and each row reopens the step that answers it', () => {
    const items = getStartedItems({ hasMachine: false, hasSignedInAgent: null, githubConnected: false, hasProject: false })
    expect(items.map((item) => [item.id, item.step])).toEqual([
      ['machine', 'machine'],
      ['github', 'code'],
    ])
  })

  test('the agents item comes after the code, as onboarding asks them', () => {
    expect(ids({ hasMachine: false, hasSignedInAgent: false, githubConnected: false })).toEqual(['machine', 'github', 'agents'])
    expect(ids({ hasSignedInAgent: false })).toEqual(['agents'])
  })

  test('a project waits for GitHub, since the code step lists GitHub repositories', () => {
    expect(ids({ githubConnected: false, hasProject: false })).toEqual(['github'])
    expect(ids({ hasProject: false })).toEqual(['project'])
  })

  test('a fact not answered yet is not shown as open, so no row appears and then vanishes', () => {
    expect(ids({ hasSignedInAgent: null, githubConnected: null, hasProject: null })).toEqual([])
    expect(ids({ hasProject: null })).toEqual([])
  })
})

// Each machine keeps its own logins (docs/plans/provider-terms-compliance.md §3.5):
// whether an agent is signed in is each machine's answer, never the account's.
describe('a signed-in agent on a machine', () => {
  const agents = (signedIn: boolean) => ({ claude: { installed: true, signedIn }, codex: { installed: true, signedIn: false }, agy: { installed: false, signedIn: false } })
  // SAFETY: `hasSignedInAgentOn` reads only `agents` of each readiness.
  const readiness = (signedIn: boolean) => ({ agents: agents(signedIn) }) as unknown as import('@solus/contracts/types').HostReadiness

  test('one machine with a signed-in agent is enough', () => {
    expect(hasSignedInAgentOn([{ id: 'a', readiness: 'ready' }, { id: 'b', readiness: 'ready' }], { a: readiness(false), b: readiness(true) })).toBe(true)
  })

  test('no machine that answered has one, and every reachable machine answered', () => {
    expect(hasSignedInAgentOn([{ id: 'a', readiness: 'ready' }, { id: 'b', readiness: 'offline' }], { a: readiness(false) })).toBe(false)
  })

  test('unknown while no machine answered, or a reachable machine has not answered yet', () => {
    expect(hasSignedInAgentOn([], {})).toBeNull()
    expect(hasSignedInAgentOn([{ id: 'a', readiness: 'ready' }], {})).toBeNull()
    expect(hasSignedInAgentOn([{ id: 'a', readiness: 'ready' }, { id: 'b', readiness: 'ready' }], { a: readiness(false) })).toBeNull()
  })
})
