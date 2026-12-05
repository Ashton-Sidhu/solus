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
const { runPlaceOf } = await import('@solus/server/integrations/integration-places')
const { installMcpServerTools, readMcpServersAgentTool, updateMcpServerAgentTool } = await import('@solus/server/integrations/mcp-server-tools')
const { COMMAND_CHANGE_REFUSAL } = await import('@solus/server/integrations/command-admission')
const { setProjectToolHost } = await import('@solus/server/execution/agents/tools/project-tools')
const { ownerKeyOf } = await import('@solus/server/admission/actor')
const { withWorkspaceToolAuthority } = await import('@solus/server/admission/workspace-tool-authority')
const { withActingScope } = await import('@solus/server/connection-credentials/acting-scope')
const { HOST_IDENTITY } = await import('@solus/server/execution/seats/acting-identity')
const { closeDb } = await import('@solus/server/db')
const { saveCodebase } = await import('@solus/server/data/codebases/codebases')
const { getInstallationId } = await import('@solus/server/admission/auth')

/**
 * The MCP server tools (docs/plans/project-mcp-servers.md): an agent changes
 * the person's servers in one project or in all projects. What matters: a
 * change in one project never reaches another project or a chat; the switch of
 * an all-projects server is per project and reversible; a move keeps the
 * record and changes only where it joins runs; a command needs `host.admin`
 * and Solus never starts one that an agent gave; credentials go through the card.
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
let idleStopsChanged: string[]
let profileRemoved: string[]
let profileSaved: string[]
let writes: InstanceType<typeof IntegrationWrites>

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
  idleStopsChanged = []
  profileRemoved = []
  profileSaved = []
  // The person reaches A and B; no other folder of the host.
  setProjectToolHost({ rpc: { listProjects: async () => [entry(projectA), entry(projectB)], codebaseList: async () => [] } } as never)
  writes = new IntegrationWrites({
    store,
    events: { broadcast: () => 1 } as never,
    gateway: { forget: (id: string) => { forgotten.push(id) }, invalidate: () => undefined, idleStopChanged: (id: string) => { idleStopsChanged.push(id) } },
    connections: { removeAllFor: () => undefined },
    oauth: {} as never,
    profile: { saved: async (_principal, integration) => { profileSaved.push(integration.name) }, removing: async (_principal, integration) => { profileRemoved.push(integration.name) } },
  })
  installMcpServerTools({
    store,
    writes,
    askToConnect: async (integration) => { asked.push(integration.name); return { ok: true, text: JSON.stringify({ askedUser: true }) } },
  })
})

afterEach(async () => {
  setProjectToolHost(null)
  installMcpServerTools(null)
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

/** An update in `project` scope unless the input names another. */
async function update(cwd: string, input: Record<string, unknown>, principal = ADMIN) {
  const result = await withActingScope({ identity: HOST_IDENTITY, personKey: OWNER }, () => withWorkspaceToolAuthority(principal, () =>
    updateMcpServerAgentTool.execute({ scope: 'project', ...input } as never, context(cwd))))
  return { ...result, body: result.ok ? JSON.parse(result.text) : null }
}

interface ReadServer { name: string; availableIn: string; enabled?: boolean; place?: string; offIn?: string[]; replaced?: true }

async function read(cwd: string, scope: 'project' | 'codebase' | 'all_projects' = 'project', codebase?: string) {
  const result = await withActingScope({ identity: HOST_IDENTITY, personKey: OWNER }, () => withWorkspaceToolAuthority(ADMIN, () =>
    readMcpServersAgentTool.execute(codebase ? { scope, codebase } : { scope }, context(cwd))))
  return JSON.parse(result.text) as { servers: ReadServer[] }
}

/** The names of the servers a run in `projectPath` gets; null is a chat. */
async function runServers(projectPath: string | null, codebaseId: string | null = null): Promise<string[]> {
  const place = await runPlaceOf(TEST_HANDLER_CTX.principal, projectPath, codebaseId)
  return (await integrationsForRun({ store }, TEST_HANDLER_CTX.actor, place)).map((integration) => integration.name).sort()
}

function inherited(name: string): Integration {
  return store.create({ name, url: `https://${name}.example.com/mcp`, slug: name, auth: { kind: 'none' } }, 'local', OWNER)
}

describe('MCP server tools', () => {
  test('a server added for one project joins only that project\'s runs, and its key goes through the card', async () => {
    const added = await update(projectA, { name: 'Keyed', server: { url: fake.keyedMcpUrl, header_names: ['X-Api-Key'] } })
    expect(added.ok).toBe(true)
    expect(added.body).toMatchObject({ saved: 'Keyed', added: true })
    // WHY: a project's server must not reach the person's other projects or chats.
    expect(await runServers(projectA)).toEqual(['Keyed'])
    expect(await runServers(projectB)).toEqual([])
    expect(await runServers(null)).toEqual([])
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
    expect(await runServers(projectA)).toEqual([])
    expect(await runServers(projectB)).toEqual(['Linear'])
    expect(await runServers(null)).toEqual(['Linear'])
    expect((await read(projectA)).servers).toEqual([expect.objectContaining({ name: 'Linear', availableIn: 'all_projects', enabled: false })])
    expect((await read(projectB)).servers).toEqual([expect.objectContaining({ name: 'Linear', availableIn: 'all_projects', enabled: true })])

    await update(projectA, { name: 'Linear', server: { enabled: true } })
    expect(await runServers(projectA)).toEqual(['Linear'])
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
    expect(await runServers(projectB)).toEqual([])
  })

  test('a project\'s own server replaces the inherited one there; a remove keeps the inherited one off and says so', async () => {
    const docs = inherited('docs')
    await update(projectA, { name: 'docs', server: { command: 'docs-mcp' } })
    // WHY: two servers of one name would show their tools twice in the project's runs.
    expect(await runServers(projectA)).toEqual(['docs'])
    expect((await integrationsForRun({ store }, TEST_HANDLER_CTX.actor, await runPlaceOf(TEST_HANDLER_CTX.principal, projectA, null)))[0]!.id).not.toBe(docs.id)
    expect(await runServers(projectB)).toEqual(['docs'])

    const removed = await update(projectA, { name: 'docs', server: null })
    expect(removed.body).toMatchObject({ removed: 'docs' })
    expect(removed.body.note).toContain('still off')
    expect(forgotten).toHaveLength(1)
    expect(store.list('local', OWNER).map((each) => each.id)).toEqual([docs.id])
    expect(await runServers(projectA)).toEqual([])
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

  test('an agent sets when a command stops without use: alone, and on a command only', async () => {
    // WHY: only a command has a process on the host, and a stop time mixed with another change would hide which one failed.
    await update(projectA, { name: 'browser', server: { command: 'browser-mcp' } })
    expect((await update(projectA, { name: 'browser', server: { idle_stop: 30, enabled: true } })).ok).toBe(false)

    const saved = await update(projectA, { name: 'browser', server: { idle_stop: 'never' } })
    expect(saved.body).toMatchObject({ saved: 'browser', servers: [{ name: 'browser', idleStop: 'never' }] })
    const [command] = store.list('local', OWNER)
    expect(command?.idleStop).toBe('never')
    expect(idleStopsChanged).toEqual([command!.id])

    await update(projectA, { name: 'docs', server: { url: fake.keyedMcpUrl, auth: 'none' } })
    expect((await update(projectA, { name: 'docs', server: { idle_stop: 5 } })).ok).toBe(false)
  })

  test('mixed fields are refused before anything is written', async () => {
    const both = await update(projectA, { name: 'x', server: { url: fake.keyedMcpUrl, command: 'node' } })
    expect(both.ok).toBe(false)
    const stray = await update(projectA, { name: 'x', server: { env_names: ['A'] } })
    expect(stray.ok).toBe(false)
    expect(store.list('local', OWNER)).toEqual([])
  })
  test('a server for all projects joins every run; it has no switch for all projects, and a remove there removes it', async () => {
    const added = await update(projectA, { name: 'Open', scope: 'all_projects', server: { url: fake.keyedMcpUrl, header_names: ['X-Api-Key'] } })
    expect(added.body).toMatchObject({ scope: 'all_projects', saved: 'Open', added: true })
    // WHY: "all projects" means every run of the person, a chat included.
    expect(await runServers(projectA)).toEqual(['Open'])
    expect(await runServers(projectB)).toEqual(['Open'])
    expect(await runServers(null)).toEqual(['Open'])

    // WHY: "off everywhere" is not a state (decision 8); the agent must not invent one.
    const everywhere = await update(projectA, { name: 'Open', scope: 'all_projects', server: { enabled: false } })
    expect(everywhere.ok).toBe(false)
    expect(await runServers(projectB)).toEqual(['Open'])

    const removed = await update(projectA, { name: 'Open', scope: 'all_projects', server: null })
    expect(removed.body).toMatchObject({ removed: 'Open' })
    expect(store.list('local', OWNER)).toEqual([])
  })

  test('the answer for all projects names where each server is available and where it is off', async () => {
    inherited('Linear')
    await update(projectA, { name: 'Linear', server: { enabled: false } })
    await update(projectB, { name: 'docs', server: { command: 'docs-mcp' } })
    const { servers } = await read(projectA, 'all_projects')
    expect(servers).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Linear', availableIn: 'all_projects', offIn: ['app'] }),
      expect.objectContaining({ name: 'docs', availableIn: 'project', place: 'site' }),
    ]))
  })

  test('a move keeps the record and changes only where it joins runs', async () => {
    const linear = inherited('Linear')
    await update(projectB, { name: 'Linear', server: { enabled: false } })

    const limited = await update(projectA, { name: 'Linear', scope: 'all_projects', server: { move_to: 'project' } })
    expect(limited.body).toMatchObject({ scope: 'project', moved: 'Linear' })
    // WHY: one project's server joins no other project or chat.
    expect(await runServers(projectA)).toEqual(['Linear'])
    expect(await runServers(projectB)).toEqual([])
    expect(await runServers(null)).toEqual([])
    // WHY: the sign-ins and tool names stay with the same record; the profile no longer carries it to other hosts.
    const [moved] = store.list('local', OWNER)
    expect(moved).toMatchObject({ id: linear.id, slug: linear.slug, projectName: 'app' })
    expect(moved!.offInProjects).toBeUndefined()
    expect(profileRemoved).toEqual(['Linear'])

    const widened = await update(projectA, { name: 'Linear', server: { move_to: 'all_projects' } })
    expect(widened.body).toMatchObject({ scope: 'all_projects', moved: 'Linear' })
    expect(await runServers(projectB)).toEqual(['Linear'])
    expect(await runServers(null)).toEqual(['Linear'])
    expect(store.list('local', OWNER)[0]).toMatchObject({ id: linear.id })
    expect(store.list('local', OWNER)[0]!.projectKey).toBeUndefined()
    expect(profileSaved).toContain('Linear')
  })

  test('a move refuses to make two servers of one name, and a command needs host.admin to reach every project', async () => {
    inherited('docs')
    await update(projectA, { name: 'docs', server: { command: 'docs-mcp' } })
    const twice = await update(projectA, { name: 'docs', server: { move_to: 'all_projects' } })
    // WHY: two all-projects servers of one name would give every run the same tools twice.
    expect(twice.ok).toBe(false)
    expect(twice.text).toContain('already available in all projects')

    await update(projectA, { name: 'tools', server: { command: 'repo-tools' } })
    const tools = store.list('local', OWNER).find((each) => each.name === 'tools')!
    await expect(writes.move(tools, null, MEMBER)).rejects.toThrow(COMMAND_CHANGE_REFUSAL)
    expect(store.list('local', OWNER).find((each) => each.name === 'tools')!.projectKey).toBeDefined()
  })
  describe('codebases', () => {
    /** A codebase of the two projects A and B on this host. */
    async function codebase(): Promise<string> {
      const installationId = getInstallationId()
      await saveCodebase('local', OWNER, { id: 'cb-1', name: 'app and site', updatedAt: Date.now(), deletedAt: null,
        roots: [{ installationId, path: projectA, name: 'app' }, { installationId, path: projectB, name: 'site' }] })
      return 'cb-1'
    }

    test('a codebase run gets the union of its members\' project servers, and the codebase switch alone decides', async () => {
      const id = await codebase()
      inherited('Linear')
      await update(projectA, { name: 'app-db', server: { command: 'app-db' } })
      await update(projectB, { name: 'site-db', server: { command: 'site-db' } })
      const outside = join(root, 'other')
      mkdirSync(outside)
      setProjectToolHost({ rpc: { listProjects: async () => [entry(projectA), entry(projectB), entry(outside)], codebaseList: async () => [] } } as never)
      await update(outside, { name: 'other-db', server: { command: 'other-db' } })
      // WHY: a codebase covers both projects, so the servers of both join its runs; a project outside it does not.
      expect(await runServers(projectA, id)).toEqual(['Linear', 'app-db', 'site-db'])
      expect(await runServers(projectB, id)).toEqual(['Linear', 'app-db', 'site-db'])

      // WHY: a project switch is for plain project sessions; a codebase session follows the codebase (decision 9).
      await update(projectA, { name: 'Linear', server: { enabled: false } })
      expect(await runServers(projectA)).toEqual(['app-db'])
      expect(await runServers(projectA, id)).toEqual(['Linear', 'app-db', 'site-db'])
      const off = await update(projectA, { name: 'site-db', scope: 'codebase', codebase: id, server: { enabled: false } })
      expect(off.body).toMatchObject({ scope: 'codebase', switched: 'site-db', enabled: false })
      expect(await runServers(projectA, id)).toEqual(['Linear', 'app-db'])
      expect(await runServers(projectB)).toEqual(['Linear', 'site-db'])
    })

    test('a server of a codebase joins only that codebase\'s runs, and a move keeps the record', async () => {
      const id = await codebase()
      const added = await update(projectA, { name: 'Keyed', scope: 'codebase', codebase: id, server: { url: fake.keyedMcpUrl, header_names: ['X-Api-Key'] } })
      expect(added.body).toMatchObject({ scope: 'codebase', saved: 'Keyed', added: true })
      expect(await runServers(projectA, id)).toEqual(['Keyed'])
      // WHY: a codebase's server is not for a plain project session or a chat.
      expect(await runServers(projectA)).toEqual([])
      expect(await runServers(null)).toEqual([])

      const [record] = store.list('local', OWNER)
      const widened = await update(projectA, { name: 'Keyed', scope: 'codebase', codebase: id, server: { move_to: 'all_projects' } })
      expect(widened.body).toMatchObject({ scope: 'all_projects', moved: 'Keyed' })
      expect(store.list('local', OWNER)[0]).toMatchObject({ id: record!.id, slug: record!.slug })
      expect(await runServers(projectA)).toEqual(['Keyed'])
      const limited = await update(projectA, { name: 'Keyed', scope: 'all_projects', codebase: id, server: { move_to: 'codebase' } })
      expect(limited.body).toMatchObject({ scope: 'codebase', moved: 'Keyed' })
      expect(store.list('local', OWNER)[0]).toMatchObject({ codebaseId: id, codebaseName: 'app and site' })
      expect(profileRemoved).toContain('Keyed')
    })

    test('in a codebase run, a member\'s server replaces the all-projects server of its name while it is on', async () => {
      const id = await codebase()
      inherited('docs')
      await update(projectA, { name: 'docs', server: { command: 'docs-mcp' } })
      const runIds = async () => (await integrationsForRun({ store }, TEST_HANDLER_CTX.actor, await runPlaceOf(TEST_HANDLER_CTX.principal, projectB, id))).map((each) => each.kind)
      // WHY: two servers of one name would give the run the same tools twice.
      expect(await runIds()).toEqual(['stdio'])
      expect((await read(projectA, 'codebase', id)).servers).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'docs', availableIn: 'all_projects', replaced: true })]))
      await update(projectA, { name: 'docs', scope: 'codebase', codebase: id, server: { enabled: false } })
      // WHY: turning the replacing server off in the codebase brings the other back (decision 10).
      expect(await runIds()).toEqual(['mcp'])
    })

    test('a container codebase reaches the repositories inside it', async () => {
      const container = join(root, 'work')
      const api = join(container, 'api')
      mkdirSync(join(api, '.git'), { recursive: true })
      mkdirSync(join(container, 'web', '.git'), { recursive: true })
      await saveCodebase('local', OWNER, { id: 'cb-work', name: 'work', updatedAt: Date.now(), deletedAt: null,
        roots: [{ installationId: getInstallationId(), path: container, name: 'work', container: true }] })
      setProjectToolHost({ rpc: { listProjects: async () => [entry(projectA), entry(api)], codebaseList: async () => [] } } as never)
      await update(api, { name: 'api-db', server: { command: 'api-db' } })
      // WHY: a container is never a project, so its repositories' servers reach its sessions through the codebase.
      expect(await runServers(container, 'cb-work')).toEqual(['api-db'])
    })
  })
})
