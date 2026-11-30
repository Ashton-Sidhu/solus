import { expect, test } from 'bun:test'
import type { ProviderUpdateStatus } from '@solus/contracts/host-update-types'
import { providerCheckText, providerUpdateDetail } from '@solus/client-core/provider-update-text'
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

test('an installation Solus does not manage updates by a switch to a native package from its own row', () => {
  // WHY: the row told the person to update the CLI by hand, while the button
  // that does it was in another section under another name.
  const external = { ...provider, installation: { method: 'external' as const, managed: false, canUpdate: false, automatic: false, path: 'C:\\Users\\a\\.local\\bin\\claude.exe', remediation: 'Update claude at C:\\Users\\a\\.local\\bin\\claude.exe, then check again.', source: 'vendor' as const } }
  const row = () => [{ id: 'codex' as const, label: 'Codex', state: 'done' as const, detail: 'Installed and signed in' }]
  const calls: Array<[string, string]> = []
  const rows = providerUpdateRows(row(), [external], actions({ selectInstallation: (agent, to) => { calls.push([agent, to]) } }))
  expect(rows[0]?.update?.label).toBe('Update to 0.171.0')
  expect(rows[0]?.update?.hint).toContain('current copy stays')
  expect(rows[0]?.detail).toBe('0.170.0')
  rows[0]?.update?.run()
  expect(calls).toEqual([['codex', 'native']])

  // A failed switch shows why.
  const failed = providerUpdateRows(row(), [{ ...external, update: { phase: 'failed', version: '0.171.0', message: 'Download failed.', updatedAt: 1 } }], actions())
  expect(failed[0]?.update?.label).toBe('Retry update to 0.171.0')
  expect(failed[0]?.detail).toBe('0.170.0\nDownload failed.')

  // A cloud host keeps the installer its image chose: no switch, only the command.
  const cloud = providerUpdateRows(row(), [external], actions({ maySelectInstallation: false }))
  expect(cloud[0]?.update).toBeUndefined()
  expect(cloud[0]?.detail).toBe('0.170.0 · 0.171.0 available\nUpdate claude at C:\\Users\\a\\.local\\bin\\claude.exe, then check again.')
})

test('a native update says the version and Up to date once it finishes, with no lasting success line', () => {
  // WHY: "1.5.20 is ready for new processes" stayed under an up-to-date row for hours.
  expect(providerUpdateDetail({ ...provider, installedVersion: '0.171.0', check: { kind: 'up-to-date', checkedAt: 2 }, update: { phase: 'succeeded', version: '0.171.0', message: 'Codex 0.171.0 is ready for new processes.', updatedAt: 1 } })).toBe('')
})
