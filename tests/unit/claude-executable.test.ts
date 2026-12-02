import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Options } from '@anthropic-ai/claude-agent-sdk'

let directory: string
let configDir: string
const savedEnv = { configDir: process.env.CLAUDE_CONFIG_DIR, toolSearch: process.env.ENABLE_TOOL_SEARCH }
let cliPath: Promise<string>
let onPathLookup = () => {}
const queries: Options[] = []
const realCliEnv = await import('@solus/server/cli-env')
const realSdk = await import('@anthropic-ai/claude-agent-sdk')
mock.module('@solus/server/cli-env', () => ({
  ...realCliEnv,
  warmCliPath: () => {
    onPathLookup()
    return cliPath
  },
}))
mock.module('@anthropic-ai/claude-agent-sdk', () => ({
  ...realSdk,
  query: ({ options }: { options: Options }) => {
    queries.push(options)
    return Object.assign((async function* () {
      yield { type: 'result', subtype: 'success', result: 'done' }
    })(), {
      supportedCommands: async () => [],
    })
  },
}))
const { ClaudeAgent } = await import('@solus/server/execution/agents/claude/claude-agent')

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'solus-claude-executable-'))
  // The host login reads this as the user's Claude settings; never the developer's own.
  configDir = mkdtempSync(join(tmpdir(), 'solus-claude-config-'))
  process.env.CLAUDE_CONFIG_DIR = configDir
  delete process.env.ENABLE_TOOL_SEARCH
  cliPath = Promise.resolve(directory)
  onPathLookup = () => {}
  queries.length = 0
})
afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
  rmSync(configDir, { recursive: true, force: true })
  for (const [name, value] of [['CLAUDE_CONFIG_DIR', savedEnv.configDir], ['ENABLE_TOOL_SEARCH', savedEnv.toolSearch]] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

function installClaude(): string {
  // WHY: Windows starts only a file with a startable extension, so the installed CLI is `claude.exe` there.
  const executable = join(directory, process.platform === 'win32' ? 'claude.exe' : 'claude')
  writeFileSync(executable, '#!/bin/sh\nexit 0\n')
  chmodSync(executable, 0o755)
  return executable
}

describe('installed Claude executable', () => {
  test('requests visible summaries without changing the selected reasoning effort', async () => {
    installClaude()
    const run = new ClaudeAgent().run({ prompt: 'hello', cwd: directory, reasoningEffort: 'low' })
    for await (const _ of run.events) { /* drain */ }
    await run.result
    expect(queries[0].settings).toEqual({ showThinkingSummaries: true })
    expect(queries[0].effort).toBe('low')
    expect(queries[0].thinking).toBeUndefined()
  })

  // WHY: a person who turns auto memory off expects it off even when their settings.json turns it on.
  // Flag settings beat the user's and the project's settings files.
  test('turns Claude auto memory off in flag settings when the seat asks for it', async () => {
    installClaude()
    const run = new ClaudeAgent().run({ prompt: 'hello', cwd: directory, seat: { home: configDir, autoMemoryOff: true } })
    for await (const _ of run.events) { /* drain */ }
    await run.result
    expect(queries[0].settings).toEqual({ showThinkingSummaries: true, autoMemoryEnabled: false })
  })

  test('does not request summaries for runs that opt out of reasoning', async () => {
    installClaude()
    const run = new ClaudeAgent().run({ prompt: 'hello', cwd: directory, disableReasoning: true })
    for await (const _ of run.events) { /* drain */ }
    await run.result
    expect(queries[0].settings).toBeUndefined()
    expect(queries[0].effort).toBeUndefined()
  })

  test('the first turn waits for PATH discovery and passes an explicit executable', async () => {
    const executable = installClaude()
    let finishLookup!: (path: string) => void
    cliPath = new Promise((resolve) => { finishLookup = resolve })
    const started = new Promise<void>((resolve) => { onPathLookup = resolve })
    const run = new ClaudeAgent().run({ prompt: 'hello', cwd: directory })
    const drain = (async () => { for await (const _ of run.events) { /* drain */ } })()
    await started
    expect(queries).toHaveLength(0)
    finishLookup(directory)
    await drain
    await run.result
    expect(queries).toHaveLength(1)
    expect(queries[0].pathToClaudeCodeExecutable).toBe(executable)
  })

  test('a missing CLI fails with setup guidance before the SDK can use its fallback', async () => {
    const run = new ClaudeAgent().run({ prompt: 'hello', cwd: directory })
    const result = run.result.catch((error: Error) => error)
    for await (const _ of run.events) { /* drain */ }
    expect(await result).toMatchObject({ message: expect.stringContaining('Install it through Solus setup') })
    expect(queries).toHaveLength(0)
  })

  test('installation and removal after boot are visible to the same agent', async () => {
    const agent = new ClaudeAgent()
    await expect(agent.supportedCommands({ cwd: directory })).rejects.toThrow('Claude Code was not found')
    const executable = installClaude()
    await expect(agent.supportedCommands({ cwd: directory })).resolves.toEqual([])
    expect(queries[0].pathToClaudeCodeExecutable).toBe(executable)
    rmSync(executable)
    await expect(agent.supportedCommands({ cwd: directory })).rejects.toThrow('Claude Code was not found')
    expect(queries).toHaveLength(1)
  })

  test('usage also requires the installed CLI', async () => {
    const agent = new ClaudeAgent()
    await expect(agent.readUsageReport()).rejects.toThrow('Claude Code was not found')
    expect(queries).toHaveLength(0)
    const executable = installClaude()
    await agent.readUsageReport()
    // This SDK stub has no usage API, so the `/usage` text fallback runs too.
    expect(queries).toHaveLength(2)
    expect(queries.map((q) => q.pathToClaudeCodeExecutable)).toEqual([executable, executable])
  })

  test('cancellation during PATH discovery does not start a CLI process', async () => {
    installClaude()
    let finishLookup!: (path: string) => void
    cliPath = new Promise((resolve) => { finishLookup = resolve })
    const started = new Promise<void>((resolve) => { onPathLookup = resolve })
    const abortController = new AbortController()
    const run = new ClaudeAgent().run({ prompt: 'hello', cwd: directory, abortController })
    const drain = (async () => { for await (const _ of run.events) { /* drain */ } })()
    await started
    abortController.abort()
    finishLookup(directory)
    await drain
    await expect(run.result).resolves.toMatchObject({ signal: 'SIGINT' })
    expect(queries).toHaveLength(0)
  })
})

// A user's auto tool search sends every MCP schema in full, and a late MCP connect then misses the
// prompt cache. Flag settings env beats settings.json env, which beats the process env.
describe('tool search in flag settings', () => {
  async function openedSettings(options: { disableReasoning?: boolean; bare?: { webAccess: boolean } } = {}) {
    installClaude()
    queries.length = 0
    const run = new ClaudeAgent().run({ prompt: 'hello', cwd: directory, ...options })
    for await (const _ of run.events) { /* drain */ }
    await run.result
    return queries[0].settings
  }
  const userSettings = (value: string) => writeFileSync(join(configDir, 'settings.json'), JSON.stringify({ env: { ENABLE_TOOL_SEARCH: value } }))
  const projectSettings = (value: string) => {
    mkdirSync(join(directory, '.claude'), { recursive: true })
    writeFileSync(join(directory, '.claude', 'settings.json'), JSON.stringify({ env: { ENABLE_TOOL_SEARCH: value } }))
  }

  test("the user's auto mode is pinned on, keeping thinking summaries", async () => {
    userSettings('auto')
    expect(await openedSettings()).toEqual({ showThinkingSummaries: true, env: { ENABLE_TOOL_SEARCH: 'true' } })
    expect(await openedSettings({ disableReasoning: true })).toEqual({ env: { ENABLE_TOOL_SEARCH: 'true' } })
  })

  test("the user's explicit choice and an unset value are left alone", async () => {
    userSettings('false')
    expect(await openedSettings()).toEqual({ showThinkingSummaries: true })
    rmSync(join(configDir, 'settings.json'))
    expect(await openedSettings()).toEqual({ showThinkingSummaries: true })
  })

  test('project settings beat user settings', async () => {
    userSettings('false')
    projectSettings('auto:50')
    expect(await openedSettings()).toEqual({ showThinkingSummaries: true, env: { ENABLE_TOOL_SEARCH: 'true' } })
    userSettings('auto')
    projectSettings('auto:100')
    expect(await openedSettings()).toEqual({ showThinkingSummaries: true })
  })

  test('the process env applies only when no settings file sets the value', async () => {
    process.env.ENABLE_TOOL_SEARCH = 'auto'
    expect(await openedSettings()).toEqual({ showThinkingSummaries: true, env: { ENABLE_TOOL_SEARCH: 'true' } })
    userSettings('true')
    expect(await openedSettings()).toEqual({ showThinkingSummaries: true })
  })

  test('a bare run loads no settings, so nothing is pinned', async () => {
    userSettings('auto')
    expect(await openedSettings({ bare: { webAccess: false } })).toEqual({ showThinkingSummaries: true })
  })
})
