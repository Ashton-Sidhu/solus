import { expect, test } from 'bun:test'
import type { ProviderUpdateStatus } from '@solus/contracts/host-update-types'
import { providerCheckText, providerInstallAction, providerUpdateDetail, providerUpdateManagementText } from '@solus/client-core/provider-update-text'
import { providerUpdateRows, type ProviderRowActions } from '@solus/workspace-ui/components/connections/lib/host-update-rows'

const provider: ProviderUpdateStatus = {
  agent: 'codex', installedVersion: '0.170.0', check: { kind: 'available', latestVersion: '0.171.0', checkedAt: 123 },
  installation: { method: 'native', managed: true, path: '/host/agents/codex', source: 'mirror', canUpdate: true, automatic: true, remediation: null },
}

function actions(overrides: Partial<ProviderRowActions> = {}): ProviderRowActions {
  return { update: () => { throw new Error('unexpected update') }, selectInstallation: () => { throw new Error('unexpected installation change') }, mayUpdate: true, maySelectInstallation: true, ...overrides }
}

test('a working installation adds no install metadata to its row', () => {
  expect(providerUpdateDetail({ ...provider, check: { kind: 'up-to-date', checkedAt: 123 } })).toBe('')
  expect(providerUpdateDetail({ ...provider, installation: { ...provider.installation!, method: 'npm', managed: false, canUpdate: false, remediation: 'Run npm install -g @openai/codex on this host.', source: 'npm' }, check: { kind: 'up-to-date', checkedAt: 123 } })).toBe('')
})

test('a failed check reports uncertainty without saying the working agent is broken', () => {
  const text = providerCheckText({ ...provider, check: { kind: 'error', message: 'Source unavailable', latestVersion: '0.171.0', checkedAt: 123 } })
  expect(text).toContain('Cannot check for updates')
  expect(text).toContain('Last known release: 0.171.0')
})

test('an automatic update started by another client disables duplicate update actions', () => {
  const rows = providerUpdateRows([{ id: 'codex', label: 'Codex', state: 'done', detail: 'Installed and signed in' }], [
    { ...provider, update: { phase: 'verifying', version: '0.171.0', message: null, updatedAt: 123 } },
  ], actions())
  expect(rows[0]?.state).toBe('busy')
  expect(rows[0]?.detail).toContain('Verifying update')
  expect(rows[0]?.update).toBeUndefined()
})

test('an external installation shows who updates it and offers Solus management at any version', () => {
  const external = { ...provider, installation: { method: 'external' as const, managed: false, canUpdate: false, automatic: false, path: 'C:\\Users\\a\\.local\\bin\\claude.exe', remediation: 'Update claude at C:\\Users\\a\\.local\\bin\\claude.exe, then check again.', source: 'vendor' as const } }
  const row = () => [{ id: 'codex' as const, label: 'Codex', state: 'done' as const, detail: 'Installed and signed in' }]
  const calls: Array<[string, string]> = []
  const rows = providerUpdateRows(row(), [external], actions({ selectInstallation: (agent, to) => { calls.push([agent, to]) } }))
  expect(rows[0]?.update?.label).toBe('Manage with Solus')
  expect(rows[0]?.detail).toBe('0.170.0 · Updates outside Solus · 0.171.0 available')
  rows[0]?.update?.run()
  expect(calls).toEqual([['codex', 'native']])

  const current = providerUpdateRows(row(), [{ ...external, check: { kind: 'up-to-date', checkedAt: 0 } }], actions())
  expect(current[0]?.update?.label).toBe('Manage with Solus')
  expect(current[0]?.detail).toBe('0.170.0 · Updates outside Solus')

  const failed = providerUpdateRows(row(), [{ ...external, update: { phase: 'failed', version: '0.171.0', message: 'Download failed.', updatedAt: 1 } }], actions())
  expect(failed[0]?.update?.label).toBe('Manage with Solus')
  expect(failed[0]?.detail).toBe('0.170.0 · Updates outside Solus · 0.171.0 available\nDownload failed.')

  const cloud = providerUpdateRows(row(), [external], actions({ maySelectInstallation: false }))
  expect(cloud[0]?.update).toBeUndefined()
  expect(cloud[0]?.detail).toBe('0.170.0 · Updated by Solus Cloud')
})

test('an updatable npm installation offers an in-place update and names npm', () => {
  const npm: ProviderUpdateStatus = {
    ...provider,
    installation: { method: 'npm', managed: false, canUpdate: true, automatic: false, path: 'C:\\npm\\codex.exe', remediation: null, source: 'npm' },
  }
  expect(providerInstallAction(npm, false)).toEqual({ kind: 'update', label: 'Update to 0.171.0' })
  expect(providerUpdateManagementText(npm, false)).toBe('Updates through Solus with npm')
})

test('a native update says the version and Up to date once it finishes, with no lasting success line', () => {
  // WHY: "1.5.20 is ready for new processes" stayed under an up-to-date row for hours.
  expect(providerUpdateDetail({ ...provider, installedVersion: '0.171.0', check: { kind: 'up-to-date', checkedAt: 2 }, update: { phase: 'succeeded', version: '0.171.0', message: 'Codex 0.171.0 is ready for new processes.', updatedAt: 1 } })).toBe('')
})
