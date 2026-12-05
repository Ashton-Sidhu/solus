import { expect, test } from 'bun:test'
import { firstLock, scopedValue, settingsHostPage, settingsProjectChoices, supportsProjectScope } from '@solus/workspace-ui/components/settings/lib/settings-scope'
import type { ProjectEntry } from '@solus/contracts/types'
import { ROUTES } from '@solus/workspace-ui/contexts/workspace/routing/route-registry'

test('only pages with project settings show a scope selector', () => {
  expect(supportsProjectScope('providers')).toBe(true)
  expect(supportsProjectScope('source-control')).toBe(true)
  // MCP servers are available in all projects or one, and switch per project (docs/plans/project-mcp-servers.md).
  expect(supportsProjectScope('mcp')).toBe(true)
  expect(supportsProjectScope('appearance')).toBe(false)
  expect(supportsProjectScope('organization')).toBe(false)
})

test('a project deep link stays selected while the host list loads, and All projects is always available', () => {
  expect(settingsProjectChoices([], '/repo/app')).toEqual([{ value: '', label: 'All projects' }, { value: '/repo/app', label: 'app' }])
  const project: ProjectEntry = { key: 'app', path: '/repo/app', folderName: 'My app', addedAt: '', lastUsedAt: '', repositoryKey: null }
  expect(settingsProjectChoices([project], '/repo/app')).toEqual([{ value: '', label: 'All projects' }, { value: '/repo/app', label: 'My app' }])
})

// WHY (docs/plans/settings-scope.md): Settings has one host menu, and its
// default is every server. Only host settings take All servers; a page that
// needs one server (a sign-in, a folder on the host, the personal settings a
// signed-out host keeps) must never write to servers the person did not pick.
test('only pages of host settings take All servers; the rest need one server', () => {
  expect(settingsHostPage('host')).toBe('values')
  expect(settingsHostPage('telemetry')).toBe('values')
  for (const tab of ['tools', 'mcp', 'skills', 'integrations', 'devices', 'webhooks'] as const) expect(settingsHostPage(tab)).toBe('grouped')
  for (const tab of ['providers', 'sharing', 'cloud', 'general', 'sessions', 'source-control', 'voice', 'appearance', 'vault'] as const) expect(settingsHostPage(tab)).toBe('one-server')
})

test('a host setting across servers shows the primary value, and Mixed only when a server differs', () => {
  expect(scopedValue([true, true])).toEqual({ value: true, isMixed: false })
  expect(scopedValue([30, 14])).toEqual({ value: 30, isMixed: true })
  // A server that has not answered yet does not make the value mixed, and does not hide the others.
  expect(scopedValue([undefined, false])).toEqual({ value: false, isMixed: false })
  expect(scopedValue<boolean>([])).toEqual({ value: undefined, isMixed: false })
  expect(scopedValue([{ a: 1 }, { a: 1 }], (left, right) => left.a === right.a).isMixed).toBe(false)
})

test('a lock on any server in scope locks the control, because a change writes to every one', () => {
  expect(firstLock([undefined, 'Managed by Acme'])).toBe('Managed by Acme')
  expect(firstLock([undefined, undefined])).toBeUndefined()
})

// WHY: a webhook names its project from the host's own list, never a typed path.
// Its empty choice says what empty means there, and a saved folder the host no
// longer lists stays visible instead of reading as no project.
test('project choices name their empty choice, and keep a saved folder the host no longer lists', () => {
  expect(settingsProjectChoices([], null, 'No project')).toEqual([{ value: '', label: 'No project' }])
  expect(settingsProjectChoices([], '/old/app', 'Choose a project')).toEqual([{ value: '', label: 'Choose a project' }, { value: '/old/app', label: 'app' }])
})

// WHY: a link to the MCP page keeps its scope, and a codebase scope is never read as a folder (docs/plans/project-mcp-servers.md).
test('the MCP page keeps a codebase or a project as its scope in the link', () => {
  expect(ROUTES.settings.serialize({ tab: 'mcp', codebase: 'cb-1' })).toBe('mcp/codebase:cb-1')
  expect(ROUTES.settings.parse('mcp/codebase:cb-1')).toEqual({ tab: 'mcp', codebase: 'cb-1' })
  expect(ROUTES.settings.parse('mcp/Users/me/app')).toEqual({ tab: 'mcp', projectCwd: 'Users/me/app' })
  expect(ROUTES.settings.parse('mcp')).toEqual({ tab: 'mcp', projectCwd: undefined })
})
