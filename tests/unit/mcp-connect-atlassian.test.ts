import { afterAll, describe, expect, mock, test } from 'bun:test'
import { ATLASSIAN_CLI_SERVER_ADDRESS, type AtlassianCliSetup, type AtlassianCliSetupRequest } from '@solus/contracts/atlassian-cli'
import type { Integration, IntegrationCreateRequest } from '@solus/contracts/integration-types'
import { singleHostServerConnections } from './helpers/server-connections-mock'
import { SvelteRunes } from './helpers/svelte-runes'

const connections = singleHostServerConnections()
mock.module('@solus/client-core/server-connections', () => ({ serverConnections: connections }))
const { mcpStore } = await import('@solus/workspace-ui/contexts/mcp')
// The connect run holds runes: it runs compiled on Svelte's client runtime, against the same store.
const runes = new SvelteRunes()
afterAll(() => runes.dispose())
const file = SvelteRunes.file
const shared = {
  'svelte/reactivity': file('node_modules/svelte/src/reactivity/index-client.js'),
  '../../../contexts/mcp': file('packages/workspace-ui/src/contexts/mcp/index.ts'),
  '@solus/contracts/integrations/command-line': file('packages/contracts/src/integrations/command-line.ts'),
  '@solus/contracts/integrations/command-server': file('packages/contracts/src/integrations/command-server.ts'),
  '@solus/contracts/integrations/integration-sign-in': file('packages/contracts/src/integrations/integration-sign-in.ts'),
  '@solus/contracts/integrations/setup-handoff': file('packages/contracts/src/integrations/setup-handoff.ts'),
}
const commandModule = runes.source('mcp-command', 'packages/workspace-ui/src/components/settings/lib/mcp-command.svelte.ts', shared)
const addressModule = runes.source('mcp-address-form', 'packages/workspace-ui/src/components/settings/lib/mcp-address-form.svelte.ts', {
  ...shared,
  '@solus/contracts/integrations/auth-choice': file('packages/contracts/src/integrations/auth-choice.ts'),
  './integration-labels': file('packages/workspace-ui/src/components/settings/lib/integration-labels.ts'),
})
const connectModule = runes.source('mcp-connect', 'packages/workspace-ui/src/components/settings/lib/mcp-connect.svelte.ts', {
  ...shared,
  './integration-labels': file('packages/workspace-ui/src/components/settings/lib/integration-labels.ts'),
  './mcp-command.svelte': commandModule,
  './mcp-address-form.svelte': addressModule,
  '@solus/contracts/integrations/oauth-callback': file('packages/contracts/src/integrations/oauth-callback.ts'),
  '@solus/contracts/integrations/server-source': file('packages/contracts/src/integrations/server-source.ts'),
  '@solus/contracts/atlassian-cli': file('packages/contracts/src/atlassian-cli.ts'),
  '../atlassian-cli/lib/cli-setup-steps': file('packages/workspace-ui/src/components/settings/atlassian-cli/lib/cli-setup-steps.ts'),
})
const { McpConnect } = await import(connectModule) as typeof import('@solus/workspace-ui/components/settings/lib/mcp-connect.svelte')
type Catalog = ConstructorParameters<typeof McpConnect>[2]

// docs/plans/atlassian-cli-server.md decisions 1 and 6 in the connect dialog:
// Atlassian is one catalog entry with two connection methods, and nothing is
// added until the person chose one. The Atlassian CLI adds its own record and
// starts the install at once. A dialog that closes before the end takes back
// what it added, ends a sign-in, and leaves a download to the host.

const ROVO_URL = 'https://mcp.atlassian.com/v1/mcp'
const record = (id: string, change: Partial<Integration>): Integration => ({
  id, organizationId: 'local', ownerKey: 'local:test', kind: 'mcp', slug: id, name: id, url: ROVO_URL,
  auth: { kind: 'oauth', registration: 'dynamic' }, disabledTools: [], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', ...change,
} as Integration)
const cliRecord = (id = 'cli-1') => record(id, { kind: 'solus', slug: 'atlassian-cli', name: 'Atlassian', url: ATLASSIAN_CLI_SERVER_ADDRESS, auth: { kind: 'cli' } })
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const catalogEntry = { name: 'Atlassian Rovo', url: ROVO_URL, asksConnectionMethod: true }

/** One host with its records, and every write the dialog asks of it. */
async function host(serverId: string, options: { records?: Integration[]; setup?: Partial<AtlassianCliSetup> } = {}) {
  const records = [...(options.records ?? [])]
  const created: IntegrationCreateRequest[] = []
  const removed: string[] = []
  const setupActions: string[] = []
  const catalogInstalls: string[] = []
  let setup: AtlassianCliSetup = { install: { state: 'waiting' }, signIn: { state: 'waiting' }, site: { state: 'waiting' }, rovoCommands: false, revision: 1, ...options.setup }
  connections.registerHost(serverId, {
    integrationList: async () => [...records],
    integrationConnectionList: async () => [],
    integrationCreate: async (request: IntegrationCreateRequest) => {
      created.push(request)
      const integration = cliRecord(`cli-${created.length}`)
      records.push(integration)
      return integration
    },
    integrationRemove: async ({ id }: { id: string }) => { removed.push(id); return { removed: true } },
    integrationCliSetup: async (request: AtlassianCliSetupRequest) => {
      setupActions.push(request.action)
      if (request.action === 'install' && setup.install.state === 'waiting') setup = { ...setup, install: { state: 'downloading', receivedBytes: 0, totalBytes: null }, revision: setup.revision + 1 }
      if (request.action === 'sign-in') setup = { ...setup, signIn: { state: 'code', userCode: '7KQ2-M4XD', verificationUrl: 'https://id.atlassian.com/device', expiresAt: '2026-12-01T10:05:00Z' }, revision: setup.revision + 1 }
      if (request.action === 'cancel') setup = { ...setup, signIn: { state: 'failed', reason: 'cancelled', message: 'The sign-in was cancelled.' }, revision: setup.revision + 1 }
      return setup
    },
  })
  await mcpStore.integrations.load(serverId)
  await flush()
  // The catalog's Add, as the Rovo MCP server uses it: a check of the address, then the record.
  const catalog = {
    installs: new Map(),
    dismiss: () => {},
    install: async (_name: string, url: string) => { catalogInstalls.push(url); return null },
  } as unknown as Catalog
  return { created, removed, setupActions, catalogInstalls, catalog }
}

describe('the one Atlassian entry', () => {
  test('asks how to connect first, and adds nothing until the person chose', async () => {
    const atlassian = await host('ask')
    const connect = new McpConnect('ask', catalogEntry, atlassian.catalog)
    await connect.start()
    expect(connect.step).toBe('method')
    expect(atlassian.created).toEqual([])
    expect(atlassian.catalogInstalls).toEqual([])
    expect(atlassian.setupActions).toEqual([])
  })

  test('the Rovo MCP server goes on as each catalog entry does', async () => {
    const atlassian = await host('rovo')
    const connect = new McpConnect('rovo', catalogEntry, atlassian.catalog)
    await connect.chooseMethod('rovo')
    expect(atlassian.catalogInstalls).toEqual([ROVO_URL])
    expect(atlassian.created).toEqual([])
    expect(atlassian.setupActions).toEqual([])
  })

  test('the record of the Rovo MCP server on the host is the dialog\'s only after that choice', async () => {
    const atlassian = await host('rovo-known', { records: [record('rovo-1', { name: 'Atlassian Rovo' })] })
    const connect = new McpConnect('rovo-known', { ...catalogEntry, integrationId: 'rovo-1' }, atlassian.catalog)
    expect(connect.integration).toBeNull()
    await connect.chooseMethod('rovo')
    expect(connect.integration?.id).toBe('rovo-1')
    expect(connect.step).toBe('sign-in')
    // The dialog did not add it, so Cancel does not remove it.
    await connect.dismiss()
    expect(atlassian.removed).toEqual([])
  })

  test('the Atlassian CLI adds its own record, beside the Rovo one, and starts the install at once', async () => {
    const atlassian = await host('cli', { records: [record('rovo-1', { slug: 'atlassian-rovo', name: 'Atlassian Rovo' })] })
    const connect = new McpConnect('cli', { ...catalogEntry, integrationId: 'rovo-1' }, atlassian.catalog)
    await connect.chooseMethod('cli')
    expect(atlassian.created).toEqual([{ name: 'Atlassian', url: ATLASSIAN_CLI_SERVER_ADDRESS, slug: 'atlassian-cli' }])
    expect(atlassian.catalogInstalls).toEqual([])
    expect(atlassian.setupActions).toEqual(['install'])
    expect(connect.integration?.auth.kind).toBe('cli')
    expect(connect.step).toBe('cli')
    expect(mcpStore.cliSetups.states.get('cli')?.setup?.install.state).toBe('downloading')
  })

  test('a host that has the CLI server uses that record, and with the binary there the sign-in follows the click', async () => {
    const atlassian = await host('cli-known', { records: [cliRecord('cli-kept')], setup: { install: { state: 'done', version: '1.4.8' } } })
    const connect = new McpConnect('cli-known', catalogEntry, atlassian.catalog)
    await connect.chooseMethod('cli')
    expect(atlassian.created).toEqual([])
    expect(connect.integrationId).toBe('cli-kept')
    expect(atlassian.setupActions).toEqual(['install', 'sign-in'])
    // Cancel ends the sign-in that the dialog started, and keeps the record it did not add.
    await connect.dismiss()
    expect(atlassian.setupActions).toEqual(['install', 'sign-in', 'cancel'])
    expect(atlassian.removed).toEqual([])
  })

  test('Change goes back to the question and takes back the record this dialog added', async () => {
    const atlassian = await host('change')
    const connect = new McpConnect('change', catalogEntry, atlassian.catalog)
    await connect.chooseMethod('cli')
    expect(connect.canChangeMethod).toBe(true)
    await connect.changeMethod()
    expect(atlassian.removed).toEqual(['cli-1'])
    expect(connect.step).toBe('method')
    expect(connect.integrationId).toBeNull()
    await connect.chooseMethod('rovo')
    expect(atlassian.catalogInstalls).toEqual([ROVO_URL])
  })

  test('a dialog that closes during the download removes its record and does not stop the download', async () => {
    const atlassian = await host('close')
    const connect = new McpConnect('close', catalogEntry, atlassian.catalog)
    await connect.chooseMethod('cli')
    await connect.dismiss()
    expect(atlassian.setupActions).toEqual(['install'])
    expect(atlassian.removed).toEqual(['cli-1'])
  })

  test('a server the host refuses to add says why, and Try again adds it', async () => {
    const atlassian = await host('refuse')
    const api = connections.apiFor('refuse')
    const create = api.integrationCreate
    api.integrationCreate = async () => { throw new Error('This host does not know the address solus:atlassian-cli.') }
    const connect = new McpConnect('refuse', catalogEntry, atlassian.catalog)
    await connect.chooseMethod('cli')
    expect(connect.addError).toBe('This host does not know the address solus:atlassian-cli.')
    expect(connect.integrationId).toBeNull()
    expect(atlassian.setupActions).toEqual([])
    api.integrationCreate = create
    await connect.start()
    expect(connect.addError).toBe('')
    expect(atlassian.setupActions).toEqual(['install'])
  })
})

describe('Connect on the row of the Atlassian CLI server', () => {
  test('opens its setup with no question, and starts the install with the dialog', async () => {
    const atlassian = await host('row', { records: [cliRecord('cli-row')] })
    const connect = new McpConnect('row', { name: 'Atlassian', url: ATLASSIAN_CLI_SERVER_ADDRESS, integrationId: 'cli-row' }, atlassian.catalog)
    expect(connect.step).toBe('cli')
    await connect.start()
    expect(atlassian.setupActions).toEqual(['install'])
    expect(atlassian.created).toEqual([])
  })
})

describe('a new server from the catalog', () => {
  test('is named before anything is added, and keeps the server\'s name and prefix before the person\'s words', async () => {
    // WHY: the slug is the prefix of its tools and cannot change after the add.
    await host('named')
    const installs: Array<{ name: string; url: string; slug?: string }> = []
    const catalog = {
      installs: new Map(),
      dismiss: () => {},
      install: async (name: string, url: string, _auth: unknown, _place: unknown, slug?: string) => { installs.push({ name, url, slug }); return null },
    } as unknown as Catalog
    const request = { name: 'Gmail', url: 'https://gmail.example/mcp', nameBase: { name: 'Gmail', slug: 'gmail' } }
    const connect = new McpConnect('named', request, catalog)
    await connect.start()
    expect(connect.step).toBe('name')
    expect(installs).toEqual([])
    await connect.confirmName(' ashton1994 ')
    expect(installs).toEqual([{ name: 'Gmail ashton1994', url: 'https://gmail.example/mcp', slug: 'gmail-ashton1994' }])

    const plain = new McpConnect('named', request, catalog)
    await plain.confirmName('')
    expect(installs.at(-1)).toEqual({ name: 'Gmail', url: 'https://gmail.example/mcp', slug: 'gmail' })
  })
})
