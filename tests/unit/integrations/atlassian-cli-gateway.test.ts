import { describe, expect, mock, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from '../helpers/bun-sqlite'
import { ATLASSIAN_CLI_SERVER_ADDRESS } from '@solus/contracts/atlassian-cli'
import type { Integration, IntegrationConnectNeeded } from '@solus/contracts/integration-types'
import type { AgentToolContext } from '@solus/server/execution/agents/tools/agent-tool'
import type { AtlassianCliCalls } from '@solus/server/integrations/atlassian-cli/atlassian-cli-server'
import type { CliAnswer } from '@solus/server/integrations/atlassian-cli/cli-run'

mock.module('node:sqlite', () => ({ DatabaseSync }))

const { IntegrationGateway } = await import('@solus/server/integrations/gateway')
const { withActingScope } = await import('@solus/server/connection-credentials/acting-scope')
const { HOST_IDENTITY } = await import('@solus/server/execution/seats/acting-identity')
const { parseCommandCatalog } = await import('@solus/server/integrations/atlassian-cli/command-catalog')
const { chosenAuth } = await import('@solus/server/integrations/integration-create')

/**
 * The Atlassian CLI server as the gateway runs it (docs/plans/atlassian-cli-server.md
 * §12.5 and decision 2): a server with no header, whose connection is the
 * person's calls of the CLI. What matters: a person with no setup gets the
 * connect card and starts no CLI, and a sign-in the CLI refuses marks the
 * connection, as a refused token does for any other server.
 */

const OWNER_SCOPE = { identity: HOST_IDENTITY, personKey: 'local:owner' }
const catalog = parseCommandCatalog(readFileSync(join(import.meta.dir, '../fixtures/atlassian-cli/help-index.jsonl'), 'utf8'))

const record: Integration = {
  id: 'int-atlassian', organizationId: 'local', ownerKey: 'local:owner', kind: 'solus', slug: 'atlassian', name: 'Atlassian',
  url: ATLASSIAN_CLI_SERVER_ADDRESS, auth: { kind: 'cli' }, disabledTools: [], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
}

function context(): AgentToolContext {
  return { provider: 'claude-code', cwd: '/tmp', sessionId: () => 'session-1', abortSignal: new AbortController().signal, parentToolUseId: () => undefined, emit: () => undefined }
}

function gatewayWith(answer: CliAnswer | null) {
  const runs: string[][] = []
  const refused: Array<{ integrationId: string; personKey: string }> = []
  const calls: AtlassianCliCalls = {
    catalog: async () => catalog,
    run: async (path) => {
      runs.push([...path])
      return answer ?? { kind: 'failed', reason: 'not-started' }
    },
    sites: async () => ['acme.atlassian.net'],
  }
  const gateway = new IntegrationGateway({ get: (id) => (id === record.id ? record : null), list: () => [record] })
  gateway.useCredentials({
    authorizationFor: async () => null,
    markNeedsSignIn: (integrationId, personKey) => { refused.push({ integrationId, personKey }) },
    // A person with no setup has no calls.
    cliCallsFor: () => (answer ? calls : null),
  })
  const raised: IntegrationConnectNeeded[] = []
  gateway.onConnectNeeded((request) => raised.push(request))
  return { gateway, runs, refused, raised }
}

describe('the Atlassian CLI server in the gateway', () => {
  test('its record signs in by its own setup: nothing is probed and no choice replaces it', async () => {
    const neverAsked = { oauthAuthAt: () => { throw new Error('no sign-in server is read for a CLI server') } }
    expect(await chosenAuth(ATLASSIAN_CLI_SERVER_ADDRESS, { kind: 'automatic' }, neverAsked)).toEqual({ kind: 'cli' })
    expect(await chosenAuth(ATLASSIAN_CLI_SERVER_ADDRESS, { kind: 'bearer' }, neverAsked)).toEqual({ kind: 'cli' })
  })

  test('a person with no setup gets the connect card, and no CLI starts', async () => {
    const { gateway, runs, raised } = gatewayWith(null)
    const result = await withActingScope(OWNER_SCOPE, () => gateway.call(record.id, 'atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1'] }, context()))
    expect(result.ok).toBe(false)
    expect(result.text).toContain('CONNECTION_REQUIRED')
    expect(result.text).toContain('Set up Atlassian')
    expect(raised).toEqual([{ integrationId: record.id, integrationName: 'Atlassian', sessionId: 'session-1' }])
    expect(runs).toEqual([])
  })

  test('the three tools are listed before anybody set the server up', async () => {
    // WHY: the "Choose tools" step and the tool switches read this list, and they come before a connection.
    const { gateway } = gatewayWith(null)
    const tools = await withActingScope(OWNER_SCOPE, () => gateway.list(record.id, 'local:owner', true))
    expect(tools.map((tool) => tool.name).sort()).toEqual(['atlassian_help', 'atlassian_read', 'atlassian_write'])
  })

  test('a person with a setup runs a command through their own calls', async () => {
    const { gateway, runs } = gatewayWith({ kind: 'data', json: { data: { key: 'PROJ-1' } } })
    const result = await withActingScope(OWNER_SCOPE, () => gateway.call(record.id, 'atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1'] }, context()))
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.text)).toEqual({ data: { key: 'PROJ-1' } })
    expect(runs).toEqual([['jira', 'workitem', 'get']])
  })

  test('a sign-in the CLI refuses marks the person\'s connection', async () => {
    const { gateway, refused } = gatewayWith({ kind: 'cli-error', code: 'AUTH_INVALID', message: 'Authentication failed.' })
    const result = await withActingScope(OWNER_SCOPE, () => gateway.call(record.id, 'atlassian_read', { command: ['jira', 'workitem', 'get'], args: ['PROJ-1'] }, context()))
    expect(result.ok).toBe(false)
    expect(refused).toEqual([{ integrationId: record.id, personKey: 'local:owner' }])
  })
})
