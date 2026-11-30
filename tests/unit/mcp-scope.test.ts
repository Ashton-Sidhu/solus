import { describe, expect, test } from 'bun:test'
import type { Codebase } from '@solus/contracts/codebases'
import type { Integration } from '@solus/contracts/integration-types'
import type { ProjectEntry } from '@solus/contracts/types'
import { availabilityLabel, isCheckedIn, isOnInScope, mcpAllProjectsChange, mcpCheckChange, isReplacedInScope, joinsScope, mayMoveServer, mcpListPlace, mcpPlaceChoices, mcpScopeOf, mcpServersInScope, type McpScope } from '@solus/client-core/mcp-scope'

/**
 * Where an MCP server is available and on, as every client shows it
 * (docs/plans/project-mcp-servers.md). What matters: a scope shows only the
 * servers that can join its runs; a codebase shows the union of its members'
 * project servers and follows its own switch alone; a server that a more
 * specific one replaces says so; and the client reads keys only from the host.
 */

function server(name: string, fields: Partial<Integration> = {}): Integration {
  return { id: fields.id ?? name, organizationId: 'local', ownerKey: 'me', kind: 'mcp', slug: name, name, url: `https://${name}.example.com`, auth: { kind: 'none' }, disabledTools: [], createdAt: '', updatedAt: '', ...fields }
}

const app: McpScope = mcpScopeOf({ kind: 'project', path: '/work/app', name: 'app', projectKey: 'key-app' })
const codebase: McpScope = mcpScopeOf({ kind: 'codebase', codebaseId: 'cb', name: 'work', members: [
  { path: '/work/app', name: 'app', projectKey: 'key-app' },
  { path: '/work/site', name: 'site', projectKey: 'key-site' },
] })

describe('MCP scope', () => {
  test('a project scope shows the servers for all projects and its own, never a codebase\'s or another project\'s', () => {
    const integrations = [server('linear'), server('docs', { projectKey: 'key-app' }), server('tools', { projectKey: 'key-other' }), server('cb-db', { codebaseId: 'cb' })]
    expect(mcpServersInScope(integrations, app).map((each) => each.name)).toEqual(['linear', 'docs'])
    expect(mcpServersInScope(integrations, null)).toHaveLength(4)
  })

  test('a codebase scope is the union of its members\' project servers and its own', () => {
    const integrations = [server('linear'), server('app-db', { projectKey: 'key-app' }), server('site-db', { projectKey: 'key-site' }), server('other', { projectKey: 'key-other' }), server('cb-db', { codebaseId: 'cb' }), server('cb2', { codebaseId: 'cb-2' })]
    expect(mcpServersInScope(integrations, codebase).map((each) => each.name)).toEqual(['linear', 'app-db', 'site-db', 'cb-db'])
  })

  test('a codebase follows its own switch; a member project\'s switch does not apply there', () => {
    const linear = server('linear', { offInProjects: ['key-app'] })
    expect(isOnInScope(linear, app)).toBe(false)
    // WHY: a codebase session follows the codebase only (decision 9).
    expect(isOnInScope(linear, codebase)).toBe(true)
    expect(isOnInScope(server('linear', { offInCodebases: ['cb'] }), codebase)).toBe(false)
  })

  test('in a codebase, a member\'s server replaces the all-projects server of its name only while it is on', () => {
    const forAll = server('Docs', { id: 'all' })
    const member = server('docs', { id: 'member', projectKey: 'key-site' })
    expect(isReplacedInScope(forAll, [forAll, member], codebase)).toBe(true)
    expect(joinsScope(forAll, [forAll, member], codebase)).toBe(false)
    const memberOff = { ...member, offInCodebases: ['cb'] }
    // WHY: turning the replacing server off brings the other back (decision 10).
    expect(isReplacedInScope(forAll, [forAll, memberOff], codebase)).toBe(false)
    expect(joinsScope(forAll, [forAll, memberOff], codebase)).toBe(true)
  })

  test('in a project, a server is replaced only when it is off there and the project has its own of that name', () => {
    const forAll = server('docs', { id: 'all', offInProjects: ['key-app'] })
    const own = server('docs', { id: 'own', projectKey: 'key-app' })
    expect(isReplacedInScope(forAll, [forAll, own], app)).toBe(true)
    expect(isReplacedInScope(forAll, [forAll], app)).toBe(false)
  })

  test('the picker lists each listed project and live codebase with the server\'s switch there', () => {
    const projects: ProjectEntry[] = [
      { key: 'key-app', path: '/work/app', folderName: 'app', addedAt: '', lastUsedAt: '', repositoryKey: null },
      { key: 'key-site', path: '/work/site', folderName: 'site', addedAt: '', lastUsedAt: '', repositoryKey: null },
    ]
    const codebases: Codebase[] = [{ id: 'cb', name: 'work', roots: [], updatedAt: 1, deletedAt: null }, { id: 'gone', name: 'old', roots: [], updatedAt: 1, deletedAt: 2 }]
    const forAll = server('linear', { offInProjects: ['key-app', 'key-unlisted'], offInCodebases: ['cb', 'gone'] })
    const choices = mcpPlaceChoices(forAll, projects, codebases)
    expect(choices.map((choice) => [choice.name, choice.place, choice.isOn])).toEqual([
      ['app', { projectPath: '/work/app' }, false],
      ['site', { projectPath: '/work/site' }, true],
      ['work', { codebaseId: 'cb' }, false],
    ])
    // WHY: the chip counts only the places the person can see and turn on again.
    expect(availabilityLabel(forAll, choices)).toBe('All projects · 2 off')
    expect(availabilityLabel(server('linear'), mcpPlaceChoices(server('linear'), projects, codebases))).toBe('All projects')

    const own = server('docs', { projectKey: 'key-site', projectName: 'site' })
    const ownChoices = mcpPlaceChoices(own, projects, codebases)
    expect(ownChoices.filter((choice) => choice.isHome).map((choice) => choice.name)).toEqual(['site'])
    expect(availabilityLabel(own, ownChoices)).toBe('site')
    // WHY: a server of one place that is off there reaches no agent, and the chip must say so.
    const ownOff = { ...own, offInProjects: ['key-site'] }
    expect(availabilityLabel(ownOff, mcpPlaceChoices(ownOff, projects, codebases))).toBe('site · off')
  })

  test('only host.admin widens where a command runs; anyone who edits it narrows it', () => {
    const command = server('local', { kind: 'stdio' })
    // WHY: a command runs code on the host (decision 7).
    expect(mayMoveServer(command, true, false)).toBe(true)
    expect(mayMoveServer({ ...command, projectKey: 'key-app' }, false, false)).toBe(false)
    expect(mayMoveServer({ ...command, projectKey: 'key-app' }, true, false)).toBe(false)
    expect(mayMoveServer({ ...command, codebaseId: 'cb' }, true, false)).toBe(true)
    expect(mayMoveServer({ ...command, projectKey: 'key-app' }, false, true)).toBe(true)
    expect(mayMoveServer(server('remote', { projectKey: 'key-app' }), false, false)).toBe(true)
  })

  test('a check turns into the switch or the move that gives the server the checked places', () => {
    const projects: ProjectEntry[] = ['app', 'site', 'docs'].map((name) => ({ key: `key-${name}`, path: `/work/${name}`, folderName: name, addedAt: '', lastUsedAt: '', repositoryKey: null }))
    const forAll = server('linear', { offInProjects: ['key-docs'] })
    const forAllChoices = mcpPlaceChoices(forAll, projects, [])
    const docs = forAllChoices[2]!
    expect(forAllChoices.map((choice) => isCheckedIn(forAll, choice))).toEqual([true, true, false])
    // A server for all projects: one check is one switch.
    expect(mcpCheckChange(forAll, forAllChoices, docs, true)).toEqual({ kind: 'switch', target: docs, enabled: true })
    expect(mcpAllProjectsChange(forAllChoices)).toEqual({ kind: 'places', turnOff: [], turnOn: [docs] })

    const own = server('docs', { projectKey: 'key-app', projectName: 'app' })
    const ownChoices = mcpPlaceChoices(own, projects, [])
    // WHY: a server of one place joins only that place, so only it shows checked.
    expect(ownChoices.map((choice) => isCheckedIn(own, choice))).toEqual([true, false, false])
    expect(mcpCheckChange(own, ownChoices, ownChoices[0]!, false)).toEqual({ kind: 'switch', target: ownChoices[0], enabled: false })
    // WHY: checking a second place must not give the server to the places left unchecked.
    expect(mcpCheckChange(own, ownChoices, ownChoices[1]!, true)).toEqual({ kind: 'places', turnOff: [ownChoices[2]], turnOn: [] })
    // With its own place off, the one checked place is a move.
    const ownOff = { ...own, offInProjects: ['key-app'] }
    const ownOffChoices = mcpPlaceChoices(ownOff, projects, [])
    expect(mcpCheckChange(ownOff, ownOffChoices, ownOffChoices[1]!, true)).toEqual({ kind: 'move', target: ownOffChoices[1] })
  })

  test('a composer lists the codebase\'s prompts and resources, else its project\'s, shared by every worktree', () => {
    expect(mcpListPlace('cb', '/work/app')).toEqual({ codebaseId: 'cb' })
    expect(mcpListPlace(null, '/work/app')).toEqual({ projectPath: '/work/app' })
    expect(mcpListPlace(null, undefined)).toBeUndefined()
  })
})
