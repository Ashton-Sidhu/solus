import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { AgentId, AgentMetadata, ModelConfig, RunConfig, StartInfo } from '@solus/contracts/types'
import { folderLocation } from '@solus/workspace-ui/contexts/workspace/run-location'
import { automationAgents } from '@solus/client-core/model-picker-agents'

/**
 * A host with only one agent installed must not be handed the other one by a
 * default that was saved before availability was known. The seeded composer is
 * built from that saved default before start() lands, so the demotion has to
 * reach the work that has not begun — not only the setting.
 */

const previousState = (globalThis as unknown as { $state?: unknown }).$state
let WorkspaceLifecycleStore: typeof import('@solus/workspace-ui/contexts/workspace/workspace-lifecycle.store.svelte')['WorkspaceLifecycleStore']
let runnableAutomationAgent: typeof import('@solus/workspace-ui/components/automations/lib/automation-agent')['runnableAutomationAgent']

beforeAll(async () => {
  ;(globalThis as unknown as { $state: unknown }).$state = Object.assign(
    <T>(value: T) => value,
    { snapshot: <T>(value: T) => value },
  )
  ;({ WorkspaceLifecycleStore } = await import('@solus/workspace-ui/contexts/workspace/workspace-lifecycle.store.svelte'))
  ;({ runnableAutomationAgent } = await import('@solus/workspace-ui/components/automations/lib/automation-agent'))
})

afterAll(() => {
  if (previousState === undefined) delete (globalThis as unknown as { $state?: unknown }).$state
  else (globalThis as unknown as { $state: unknown }).$state = previousState
})

function agent(id: AgentId, available: boolean): AgentMetadata {
  return { id, label: id, available, models: [], defaultModel: '' } as AgentMetadata
}

function run(provider: AgentId | null): RunConfig {
  return {
    provider,
    location: folderLocation({ serverId: 'host', path: '/repo' }),
    modelConfig: { modelId: 'claude-opus-5', reasoningEffort: 'high', contextWindow: null, fastMode: false },
  } as RunConfig
}

const CODEX_DEFAULT: ModelConfig = {
  modelId: 'gpt-5.6-luna',
  reasoningEffort: 'medium',
  contextWindow: null,
  fastMode: false,
}

/** The seeded composer plus the setting, as the demotion sees them. */
function lifecycleFor(activeAgent: AgentId, runs: RunConfig[]) {
  const settings = { activeAgent }
  const store = new WorkspaceLifecycleStore({
    registry: { tabOrder: [], sessionFor: () => undefined },
    settings,
    config: {
      refreshDefaultModel: () => {},
      followActiveSessionAgent: (agentId: AgentId) => { settings.activeAgent = agentId },
      defaultModelConfigFor: () => ({ ...CODEX_DEFAULT }),
    },
    planStore: { hydrateAnnotations() {} },
    agent: { hydrate() {} },
    defaultRunConfig: () => ({ location: folderLocation({ serverId: 'host', path: '/repo' }) }),
    unstartedRuns: () => runs,
    refreshGitState: async () => ({ ok: true }),
    ctxFor: () => ({ session: { sessionId: 'tab-1' } }),
    loadTranscript: async () => ({ messages: [], progress: null, planIds: [] }),
    rebuildAgentConversations: () => {},
  } as never)
  const applyAgents = (agents: AgentMetadata[], opts = { fresh: true }) => {
    ;(store as unknown as { applyAgents(result: StartInfo, opts: { fresh: boolean }): void })
      .applyAgents({ version: '0', projectPath: '/repo', homePath: '/home', agents } as StartInfo, opts)
  }
  return { settings, applyAgents }
}

describe('a host with one agent installed', () => {
  test('moves the saved default and the composer built from it onto the installed agent', () => {
    const draftRun = run('claude-code')
    const { settings, applyAgents } = lifecycleFor('claude-code', [draftRun])

    applyAgents([agent('claude-code', false), agent('codex', true)])

    expect(settings.activeAgent).toBe('codex')
    // Without this the first prompt of a fresh install runs an agent that is
    // not on the host.
    expect(draftRun.provider).toBe('codex')
    expect(draftRun.modelConfig).toEqual(CODEX_DEFAULT)
  })

  test('leaves a run alone when its agent is installed', () => {
    const draftRun = run('claude-code')
    const { settings, applyAgents } = lifecycleFor('claude-code', [draftRun])

    applyAgents([agent('claude-code', true), agent('codex', true)])

    expect(settings.activeAgent).toBe('claude-code')
    expect(draftRun.provider).toBe('claude-code')
  })

  test('leaves everything alone when nothing is installed, so the demotion never invents an agent', () => {
    const draftRun = run('claude-code')
    const { settings, applyAgents } = lifecycleFor('claude-code', [draftRun])

    applyAgents([agent('claude-code', false), agent('codex', false)])

    expect(settings.activeAgent).toBe('claude-code')
    expect(draftRun.provider).toBe('claude-code')
  })

  test('a run with no agent of its own reads the demoted setting at send', () => {
    const draftRun = run(null)
    const { settings, applyAgents } = lifecycleFor('claude-code', [draftRun])

    applyAgents([agent('claude-code', false), agent('codex', true)])

    expect(settings.activeAgent).toBe('codex')
    expect(draftRun.provider).toBeNull()
  })
})

describe('the agent a new automation is created on', () => {
  test('honors a pinned agent the host can run', () => {
    const agents = [agent('claude-code', true), agent('codex', true)]
    expect(runnableAutomationAgent(agents, 'codex')).toBe('codex')
  })

  test('drops a pinned agent the host cannot run, so the automation is not saved unrunnable', () => {
    const agents = [agent('claude-code', true), agent('codex', false)]
    expect(runnableAutomationAgent(agents, 'codex')).toBe('claude-code')
  })

  test('picks the installed agent when nothing is pinned', () => {
    const agents = [agent('claude-code', false), agent('codex', true)]
    expect(runnableAutomationAgent(agents, undefined)).toBe('codex')
  })

  test('the model picker keeps an agent that is not installed, so it can show it disabled', () => {
    const agents = [agent('claude-code', true), agent('codex', false)]
    expect(automationAgents(agents).map((entry) => entry.id)).toEqual(['claude-code', 'codex'])
  })

  test('an Antigravity host can run an automation on Antigravity', () => {
    const agents = [agent('claude-code', false), agent('antigravity', true)]
    expect(runnableAutomationAgent(agents, 'antigravity')).toBe('antigravity')
  })

  test('never offers an agent with no headless runner', () => {
    const agents = [agent('opencode', true), agent('codex', true)]
    expect(runnableAutomationAgent(agents, 'opencode')).toBe('codex')
  })
})

/**
 * Installed is not usable. On a host with seats (a cloud machine) every agent's
 * program is installed, and the host says an agent the person has not connected
 * is unavailable. The default and the composers that have begun nothing follow
 * that answer as they follow a missing program.
 */
describe('an agent the person has not connected', () => {
  const notConnected = (id: AgentId): AgentMetadata => ({ ...agent(id, false), needsConnection: true, unavailableReason: 'Not connected' })

  test('moves the default and the seeded composer onto the connected agent', () => {
    const draftRun = run('claude-code')
    const { settings, applyAgents } = lifecycleFor('claude-code', [draftRun])

    applyAgents([notConnected('claude-code'), agent('codex', true)])

    expect(settings.activeAgent).toBe('codex')
    expect(draftRun.provider).toBe('codex')
    expect(draftRun.modelConfig).toEqual(CODEX_DEFAULT)
  })

  test('keeps a composer on an agent the person chose there and can connect', () => {
    // WHY: the picker offers the connect for that agent and the composer's send
    // button starts it (design E2). Moving the draft at each fresh answer, as a
    // sign-in starts, would take the agent away while the person connects it.
    const draftRun = run('claude-code')
    const { settings, applyAgents } = lifecycleFor('codex', [draftRun])

    applyAgents([notConnected('claude-code'), agent('codex', true), agent('antigravity', true)])

    expect(settings.activeAgent).toBe('codex')
    expect(draftRun.provider).toBe('claude-code')
  })

  test('moves a composer off an agent that is not installed to the default, not the first in the list', () => {
    const draftRun = run('claude-code')
    const { applyAgents } = lifecycleFor('codex', [draftRun])

    applyAgents([agent('claude-code', false), agent('antigravity', true), agent('codex', true)])

    expect(draftRun.provider).toBe('codex')
  })

  test('an answer from the cache moves nothing: only a fresh answer from the host can', () => {
    const draftRun = run('claude-code')
    const { settings, applyAgents } = lifecycleFor('claude-code', [draftRun])

    applyAgents([notConnected('claude-code'), agent('codex', true)], { fresh: false })

    expect(settings.activeAgent).toBe('claude-code')
    expect(draftRun.provider).toBe('claude-code')
  })
})
