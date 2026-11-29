import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from '../helpers/bun-sqlite'
import { resetTestDatabase } from '../helpers/test-db'
import { TEST_HANDLER_CTX } from '../helpers/handler-ctx'
import { startFakeServers, type FakeServers } from './fake-servers'
import type { Integration } from '@solus/contracts/integration-types'
import type { ProjectEntry } from '@solus/contracts/types'
import type { Principal } from '@solus/server/admission/principal'

mock.module('node:sqlite', () => ({ DatabaseSync }))

const { IntegrationWrites } = await import('@solus/server/integrations/integration-create')
const { IntegrationStore } = await import('@solus/server/integrations/integration-store')
const { integrationsForRun } = await import('@solus/server/integrations/integration-tools')
const { installProjectMcpTools, readProjectMcpServersAgentTool, updateProjectMcpServerAgentTool } = await import('@solus/server/integrations/project-mcp-tools')
const { COMMAND_CHANGE_REFUSAL } = await import('@solus/server/integrations/command-admission')
const { setProjectToolHost } = await import('@solus/server/execution/agents/tools/project-tools')
const { ownerKeyOf } = await import('@solus/server/admission/actor')
const { withWorkspaceToolAuthority } = await import('@solus/server/admission/workspace-tool-authority')
const { withActingScope } = await import('@solus/server/vault/acting-scope')
const { HOST_IDENTITY } = await import('@solus/server/execution/seats/acting-identity')
const { closeDb } = await import('@solus/server/db')

/**
 * The project MCP tools (docs/plans/project-mcp-servers.md): an agent changes
 * the servers of one project for its person. What matters: a change in one
 * project never reaches another project or a chat; the switch of an inherited
 * server is per project and reversible; a command needs `host.admin` and Solus
 * never starts one that an agent gave; credentials go through the card.
 */

const OWNER = ownerKeyOf(TEST_HANDLER_CTX.actor)!
const ADMIN: Principal = TEST_HANDLER_CTX.principal
const MEMBER: Principal = { kind: 'org-member', userId: 'member-1', organizationId: 'org1', organizationRole: 'member', teamIds: [], hostKind: 'personal', displayName: 'Member', deviceId: 'member-device', deviceLabel: 'Browser', expiresAt: Date.now() + 300_000 }

const store = new IntegrationStore()
let fake: FakeServers
let root: string
let projectA: string
let projectB: string
let asked: string[]
let forgotten: string[]

function entry(path: string): ProjectEntry {
  return { key: path, path, folderName: path.split('/').at(-1)!, addedAt: '2026-11-29T00:00:00Z', lastUsedAt: '2026-11-29T00:00:00Z', repositoryKey: null }
}

beforeAll(async () => {
  fake = await startFakeServers()
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'solus-project-mcp-'))
  projectA = join(root, 'app')
  projectB = join(root, 'site')
  mkdirSync(projectA)
  mkdirSync(projectB)
  asked = []
  forgotten = []
  // The person reaches A and B; no other folder of the host.
  setProjectToolHost({ rpc: { listProjects: async () => [entry(projectA), entry(projectB)], codebaseList: async () => [] } } as never)
  installProjectMcpTools({
    store,
    writes: new IntegrationWrites({
      store,
      events: { broadcast: () => 1 } as never,
      gateway: { forget: (id: string) => { forgotten.push(id) }, invalidate: () => undefined },
      connections: { removeAllFor: () => undefined },
      oauth: {} as never,
    }),
    askToConnect: async (integration) => { asked.push(integration.name); return { ok: true, text: JSON.stringify({ askedUser: true }) } },
  })
})

afterEach(async () => {
  setProjectToolHost(null)
  installProjectMcpTools(null)
  rmSync(root, { recursive: true, force: true })
  await resetTestDatabase()
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(process.env.SOLUS_DATA_DIR!, `solus.db${suffix}`), { force: true })
})

afterAll(async () => {
  closeDb()
  await fake.close()
})

function context(cwd: string) {
  return { provider: 'claude-code' as const, cwd, sessionId: () => undefined, abortSignal: new AbortController().signal, parentToolUseId: () => undefined, emit: () => {} }
}

async function update(cwd: string, input: Record<string, unknown>, principal = ADMIN) {
  const result = await withActingScope({ identity: HOST_IDENTITY, personKey: OWNER }, () => withWorkspaceToolAuthority(principal, () =>
    updateProjectMcpServerAgentTool.execute(input as never, context(cwd))))
  return { ...result, body: result.ok ? JSON.parse(result.text) : null }
}

async function read(cwd: string) {
  const result = await withActingScope({ identity: HOST_IDENTITY, personKey: OWNER }, () => withWorkspaceToolAuthority(ADMIN, () =>
    readProjectMcpServersAgentTool.execute({}, context(cwd))))
  return JSON.parse(result.text) as { servers: Array<{ name: string; from: string; enabled: boolean }> }
}

/** The names of the servers a run in `projectPath` gets; null is a chat. */
function runServers(projectPath: string | null): string[] {
  return integrationsForRun({ store }, TEST_HANDLER_CTX.actor, projectPath).map((integration) => integration.name).sort()
}

function inherited(name: string): Integration {
  return store.create({ name, url: `https://${name}.example.com/mcp`, slug: name, auth: { kind: 'none' } }, 'local', OWNER)
}

describe('project MCP tools', () => {
  test('a server added for one project joins only that project\'s runs, and its key goes through the card', async () => {
    const added = await update(projectA, { name: 'Keyed', server: { url: fake.keyedMcpUrl, header_names: ['X-Api-Key'] } })
    expect(added.ok).toBe(true)
    expect(added.body).toMatchObject({ saved: 'Keyed', added: true })
    // WHY: a project's server must not reach the person's other projects or chats.
    expect(runServers(projectA)).toEqual(['Keyed'])
    expect(runServers(projectB)).toEqual([])
    expect(runServers(null)).toEqual([])
    // WHY: a value is never in the conversation; the person gives it in the card.
    expect(asked).toEqual(['Keyed'])
    expect(JSON.stringify(added.body)).not.toContain('X-Api-Key-value')

    // Replace: the same record takes the new address, so the person's connection and tool prefix stay.
    const before = store.list('local', OWNER)[0]!
    const replaced = await update(projectA, { name: 'Keyed', server: { url: `${fake.keyedMcpUrl}?v=2` } })
    expect(replaced.body).toMatchObject({ saved: 'Keyed', added: false })
    expect(store.list('local', OWNER).map((each) => [each.id, each.url])).toEqual([[before.id, `${fake.keyedMcpUrl}?v=2`]])
  })

  test('the switch turns an inherited server off in one project only, and on again', async () => {
    inherited('Linear')
    const off = await update(projectA, { name: 'Linear', server: { enabled: false } })
    expect(off.body).toMatchObject({ switched: 'Linear', enabled: false })
    // WHY: turning a server off for one project must leave every other project and chat as it was.
    expect(runServers(projectA)).toEqual([])
    expect(runServers(projectB)).toEqual(['Linear'])
    expect(runServers(null)).toEqual(['Linear'])
    expect((await read(projectA)).servers).toEqual([expect.objectContaining({ name: 'Linear', from: 'inherited', enabled: false })])
    expect((await read(projectB)).servers).toEqual([expect.objectContaining({ name: 'Linear', from: 'inherited', enabled: true })])

    await update(projectA, { name: 'Linear', server: { enabled: true } })
    expect(runServers(projectA)).toEqual(['Linear'])
    expect(store.list('local', OWNER)[0]!.offInProjects).toBeUndefined()
  })

  test('a command needs host.admin, and Solus never starts one that an agent gave', async () => {
    const refused = await update(projectA, { name: 'repo-tools', server: { command: 'node', args: ['tools.js'] } }, MEMBER)
    expect(refused).toMatchObject({ ok: false, text: COMMAND_CHANGE_REFUSAL })
    expect(store.list('local', OWNER)).toEqual([])

    const added = await update(projectA, { name: 'repo-tools', server: { command: 'node', args: ['tools.js'], env_names: ['REPO_TOKEN'] } })
    // WHY: a command runs as code on the host; the person reads it and starts it in Settings.
    expect(added.body).toMatchObject({ saved: 'repo-tools', added: true, started: false })
    const [command] = store.list('local', OWNER)
    expect(command).toMatchObject({ kind: 'stdio', launch: { command: 'node', args: ['tools.js'], cwd: projectA }, auth: { kind: 'env', names: ['REPO_TOKEN'] } })
    expect(asked).toEqual(['repo-tools'])
    expect(runServers(projectB)).toEqual([])
  })

  test('a project\'s own server replaces the inherited one there; a remove keeps the inherited one off and says so', async () => {
    const docs = inherited('docs')
    await update(projectA, { name: 'docs', server: { command: 'docs-mcp' } })
    // WHY: two servers of one name would show their tools twice in the project's runs.
    expect(runServers(projectA)).toEqual(['docs'])
    expect(integrationsForRun({ store }, TEST_HANDLER_CTX.actor, projectA)[0]!.id).not.toBe(docs.id)
    expect(runServers(projectB)).toEqual(['docs'])

    const removed = await update(projectA, { name: 'docs', server: null })
    expect(removed.body).toMatchObject({ removed: 'docs' })
    expect(removed.body.note).toContain('still off')
    expect(forgotten).toHaveLength(1)
    expect(store.list('local', OWNER).map((each) => each.id)).toEqual([docs.id])
    expect(runServers(projectA)).toEqual([])
  })

  test('a remove does not reach an inherited server, and a project the person does not reach is refused', async () => {
    inherited('Linear')
    const removed = await update(projectA, { name: 'Linear', server: null })
    expect(removed.ok).toBe(false)
    expect(removed.text).toContain('enabled: false')
    expect(store.list('local', OWNER)).toHaveLength(1)

    const outside = join(root, 'other')
    mkdirSync(outside)
    const refused = await update(outside, { name: 'Linear', server: { enabled: false } })
    expect(refused.ok).toBe(false)
    expect(refused.text).toContain('list_projects')
    expect(store.list('local', OWNER)[0]!.offInProjects).toBeUndefined()
  })

  test('mixed fields are refused before anything is written', async () => {
    const both = await update(projectA, { name: 'x', server: { url: fake.keyedMcpUrl, command: 'node' } })
    expect(both.ok).toBe(false)
    const stray = await update(projectA, { name: 'x', server: { env_names: ['A'] } })
    expect(stray.ok).toBe(false)
    expect(store.list('local', OWNER)).toEqual([])
  })
})
