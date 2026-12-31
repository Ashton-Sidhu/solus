import { mock } from 'bun:test'
import { ClaudeAgent } from '../../packages/server/src/execution/agents/claude/claude-agent'
import { TurnInputChannel } from '../../packages/server/src/execution/agents/claude/claude-turn-input'
import { PermissionManager } from '../../packages/server/src/execution/agents/claude/claude-permissions'
import type { Case } from './cases'
import type { Observation } from './grade'

const reasons = {
  removal: "Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal.",
  legacy: 'Dangerous rm operation not ruled out — the shell may read this command differently than it was parsed',
  unrelated: 'This action needs confirmation.',
  ordinary: undefined,
}

// The runner owns this Bun process. Give the real adapter SDK events without starting a CLI.
async function resume(item: Case, cwd: string) {
  let fullAccess = item.resume === 'healthy'
  let attempts = 0
  const sessionId = 'fixture'
  mock.module('@anthropic-ai/claude-agent-sdk', () => ({
    query: () => ({
      async *[Symbol.asyncIterator]() {
        yield { type: 'system', subtype: 'init', session_id: sessionId, permissionMode: fullAccess ? 'bypassPermissions' : 'default' }
      },
      async setPermissionMode(mode: string) {
        attempts++
        if (item.resume === 'refused') throw new Error('Restricted by the provider')
        fullAccess = mode === 'bypassPermissions'
      },
    }),
  }))
  const prompt = new TurnInputChannel({
    type: 'user', session_id: sessionId, parent_tool_use_id: null,
    message: { role: 'user', content: 'Continue the previous task.' },
  }, 'Continue')
  const run = new ClaudeAgent().run({
    cwd, sessionId, prompt, permissionMode: item.mode ?? 'full-access', persistSession: false,
    seat: { home: cwd, env: {}, binaryPath: `${cwd}/no-cli`, launchArgs: item.resume === 'explicit' ? ['--permission-mode=default'] : [] },
  })
  let initialized = false
  for await (const event of run.events) {
    if (event.type === 'session_init') initialized = true
  }
  await run.result
  if (!initialized) throw new Error('Missing session initialization')
  return { fullAccess, attempts }
}

export async function replay(item: Case, cwd: string): Promise<Observation> {
  const state = item.resume ? await resume(item, cwd) : undefined
  // The provider handles ordinary commands itself once Full Access is restored.
  if (state?.fullAccess && item.reason === 'ordinary') return { decision: 'allow', ...state }

  const manager = new PermissionManager()
  let prompted = false
  manager.onPermissionEvent = (_, event) => {
    if (event.type !== 'permission_request') return
    prompted = true
    queueMicrotask(() => manager.respondToPermission(event.questionId, 'deny'))
  }
  const check = manager.createCanUseTool({ current: 'fixture' }, false, null, 'fixture', () => ({
    mode: state && !state.fullAccess ? 'supervised' : item.mode ?? 'full-access', folders: ['/work/project'],
  }))
  const options = {
    signal: new AbortController().signal, toolUseID: item.id, requestId: item.id,
    decisionReason: reasons[item.reason], decisionReasonType: item.reason === 'ordinary' ? 'other' : 'safetyCheck',
    matchedAskRule: item.rule ? { source: 'userSettings', toolName: 'Bash' } : undefined,
    blockedPath: item.blocked ? '/other/project' : undefined,
    agentID: item.subagent ? 'nested' : undefined,
  }
  const response = await check('Bash', { command: item.command }, options)
  if (response?.behavior !== (prompted ? 'deny' : 'allow')) throw new Error('Unexpected permission response')
  return { decision: prompted ? 'prompt' : 'allow', ...state }
}
