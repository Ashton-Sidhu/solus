import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { atlassianCliMcpServer, type AtlassianCliCalls } from '@solus/server/integrations/atlassian-cli/atlassian-cli-server'
import type { CliAnswer } from '@solus/server/integrations/atlassian-cli/cli-run'
import { parseCommandCatalog } from '@solus/server/integrations/atlassian-cli/command-catalog'

/**
 * The three tools of the Atlassian CLI server (docs/plans/atlassian-cli-server.md
 * §12.5), as an agent reaches them: through MCP. The CLI is a fake that
 * records each run, so a test sees exactly what would start.
 */

const catalog = parseCommandCatalog(readFileSync(join(import.meta.dir, '../fixtures/atlassian-cli/help-index.jsonl'), 'utf8'))

interface Run { path: string[]; args: string[]; site: string | null }

async function connect(answer: CliAnswer = { kind: 'data', json: { data: { key: 'PROJ-1' } } }) {
  const runs: Run[] = []
  const refused: string[] = []
  const calls: AtlassianCliCalls = {
    catalog: async () => catalog,
    run: async (path, args, site) => {
      runs.push({ path: [...path], args: [...args], site })
      return answer
    },
    sites: async () => ['acme.atlassian.net', 'acme-support.atlassian.net'],
  }
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
  await atlassianCliMcpServer(calls, { onRefused: (message) => refused.push(message) }).connect(serverEnd)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(clientEnd)
  const call = async (name: string, input: Parameters<Client['callTool']>[0]['arguments']) => {
    const result = await client.callTool({ name, arguments: input })
    const first = result.content[0]
    return { isError: result.isError === true, text: first?.type === 'text' ? first.text : '' }
  }
  return { client, call, runs, refused }
}

describe('the tools an agent sees', () => {
  test('three tools; the two that read say so, and the write tool asks first', async () => {
    const { client } = await connect()
    const { tools } = await client.listTools()
    // WHY: the gateway asks the person before a tool that is not read-only. A wrong hint lets a write run unasked.
    expect(tools.map((tool) => ({ name: tool.name, readOnly: tool.annotations?.readOnlyHint, destructive: tool.annotations?.destructiveHint }))).toEqual([
      { name: 'atlassian_help', readOnly: true, destructive: false },
      { name: 'atlassian_read', readOnly: true, destructive: false },
      { name: 'atlassian_write', readOnly: false, destructive: true },
    ])
  })

  test('the server tells the agent the method', async () => {
    const { client } = await connect()
    expect(client.getInstructions()).toContain('atlassian_help')
  })
})

describe('atlassian_read and atlassian_write', () => {
  test('an admitted command runs with its arguments as given', async () => {
    const { call, runs } = await connect()
    const result = await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1', '--fields', 'summary'] })
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text)).toEqual({ data: { key: 'PROJ-1' } })
    expect(runs).toEqual([{ path: ['jira', 'workitem', 'get'], args: ['PROJ-1', '--fields', 'summary'], site: null }])
  })

  test('a refused command starts nothing', async () => {
    // WHY: the rule runs before the process. A refusal that still ran the command would be no rule.
    const { call, runs } = await connect()
    expect((await call('atlassian_read', { command: ['jira', 'workitem', 'delete'], args: ['PROJ-1'] })).isError).toBe(true)
    expect((await call('atlassian_write', { command: ['login'] })).isError).toBe(true)
    expect((await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1', '--profile', 'other'] })).isError).toBe(true)
    expect(runs).toEqual([])
  })

  test('a site is one of the person\'s sites, from the input or from the CLI\'s own --site', async () => {
    const { call, runs } = await connect()
    await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1'], site: 'acme-support.atlassian.net' })
    // The CLI's help examples use `--site hello`: the option is taken out of the arguments and checked.
    await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1', '--site', 'acme'] })
    await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['--site=https://acme.atlassian.net/', 'PROJ-1'] })
    expect(runs.map((run) => run.site)).toEqual(['acme-support.atlassian.net', 'acme.atlassian.net', 'acme.atlassian.net'])
    expect(runs.every((run) => !run.args.some((argument) => argument.includes('site')))).toBe(true)

    const other = await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1'], site: 'evil.example.com' })
    expect(other.isError).toBe(true)
    expect(other.text).toContain('acme.atlassian.net')
    expect(runs).toHaveLength(3)
  })
})

describe('atlassian_help', () => {
  test('search runs the CLI\'s help with words only', async () => {
    const { call, runs } = await connect({ kind: 'data', json: { kind: 'help_search', agent_guidance: 'set TWG_AGENT_DEFAULTS=1', records: [] } })
    const result = await call('atlassian_help', { search: 'jira sprint --all -o text', namespace: 'jira' })
    expect(runs).toEqual([{ path: ['help'], args: ['jira', 'sprint', 'text', '--brief', '--limit', '10', '--namespace', 'jira'], site: null }])
    // The CLI's note tells an agent to set an environment variable. The host owns the environment.
    expect(result.text).not.toContain('TWG_AGENT_DEFAULTS')
    expect(JSON.parse(result.text)).toEqual({ kind: 'help_search', records: [] })
  })

  test('describe gives each command as one argument, and no skill document', async () => {
    const { call, runs } = await connect()
    await call('atlassian_help', { describe: ['jira workitem get', 'skill:twg-jira'] })
    expect(runs).toEqual([{ path: ['help', 'describe'], args: ['jira workitem get'], site: null }])
  })

  test('neither search nor describe is a refusal', async () => {
    const { call, runs } = await connect()
    expect((await call('atlassian_help', {})).isError).toBe(true)
    expect(runs).toEqual([])
  })
})

describe('an answer of the CLI', () => {
  test('an expired sign-in reports the connection as refused, so the person gets the connect card', async () => {
    const { call, refused } = await connect({ kind: 'cli-error', code: 'AUTH_REQUIRED', message: 'authentication required. No valid credentials found.' })
    const result = await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1'] })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('sign in again')
    expect(refused).toEqual(['authentication required. No valid credentials found.'])
  })

  test('another error of the CLI goes to the agent and leaves the connection as it is', async () => {
    const { call, refused } = await connect({ kind: 'cli-error', code: 'TWG_TOOL_EXECUTION_FAILED', message: 'Failed to query projects' })
    const result = await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1'] })
    expect(result).toEqual({ isError: true, text: 'TWG_TOOL_EXECUTION_FAILED: Failed to query projects' })
    expect(refused).toEqual([])
  })

  test('a usage error goes back as the CLI wrote it', async () => {
    const { call } = await connect({ kind: 'usage-error', text: 'error: missing required argument \'id\'' })
    expect(await call('atlassian_read', { command: ['jira', 'workitem', 'get'] })).toEqual({ isError: true, text: 'error: missing required argument \'id\'' })
  })

  test('a large answer is cut, with a note, so it does not fill the context', async () => {
    const { call } = await connect({ kind: 'data', json: { data: 'x'.repeat(200_000) } })
    const result = await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1'] })
    expect(result.text.length).toBeLessThan(61_000)
    expect(result.text).toContain('ask for less')
  })

  test('a call that did not end says why', async () => {
    const { call } = await connect({ kind: 'failed', reason: 'timeout' })
    expect((await call('atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1'] })).text).toContain('did not answer in time')
  })
})
