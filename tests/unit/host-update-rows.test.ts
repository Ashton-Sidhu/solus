import { expect, test } from 'bun:test'
import { checkStatusLine, hostUpdateLine, providerSummary, providerUpdateRows, type ProviderRowActions } from '@solus/workspace-ui/components/connections/lib/host-update-rows'
import type { HostUpdateStatus, ProviderInstallation, ProviderUpdateStatus } from '@solus/contracts/host-update-types'
import { codingProviderRows } from '@solus/workspace-ui/components/servers/lib/host-onboarding'
import type { HostReadiness, SetupAgent } from '@solus/contracts/types'

function actions(overrides: Partial<ProviderRowActions> = {}): ProviderRowActions {
  return {
    update: () => { throw new Error('unexpected update') },
    selectInstallation: () => { throw new Error('unexpected installation change') },
    mayUpdate: true,
    maySelectInstallation: true,
    ...overrides,
  }
}

test('an older host without a status is unknown, not up to date', () => {
  expect(hostUpdateLine(undefined)).toBe('Update status not reported by this host')
  expect(checkStatusLine({ kind: 'idle', reason: 'Development build' })).toBe('Development build')
  expect(checkStatusLine({ kind: 'error', message: 'Offline', latestVersion: '2.0.0', checkedAt: 0 })).toContain('last known release 2.0.0')
})

test('finishing a provider update preserves visible sign-in status and optional account access', () => {
  for (const agent of ['claude', 'codex'] as const) {
    for (const signedIn of [true, false]) {
      const readiness: HostReadiness = {
        platform: 'linux', home: '/home/test', projectsRoot: '/home/test/projects',
        git: { installed: true, identity: null, credentialHelper: false },
        github: { solusToken: false, solusLogin: null, ghCli: false, ghAuthenticated: false },
        ssh: { publicKeys: [] }, installGit: null, installGh: null,
        agents: {
          claude: { installed: true, signedIn },
          codex: { installed: true, signedIn },
        },
      }
      const signIns: Array<{ agent: SetupAgent; force?: boolean }> = []
      const rows = () => codingProviderRows({
        readiness, stages: { claude: null, codex: null },
        add: (agent, opts) => signIns.push({ agent, force: opts?.force }),
      })
      let updated: SetupAgent | undefined
      const before = providerUpdateRows(rows(), [{ agent, installedVersion: '1.0.0', check: { kind: 'available', latestVersion: '2.0.0', checkedAt: 0 } }], actions({ update: (agent) => { updated = agent } }))
      const pending = before.find((row) => row.id === agent)!
      // An available update must not take the place of the account action.
      expect(pending.secondary?.label).toBe(signedIn ? 'Switch account' : undefined)
      pending.update!.run()
      expect(updated).toBe(agent)
      expect(signIns).toEqual([])

      const after = providerUpdateRows(rows(), [{ agent, installedVersion: '2.0.0', check: { kind: 'up-to-date', checkedAt: Date.now() } }], actions())
      const row = after.find((row) => row.id === agent)!
      // The check mark beside the name (state 'done') says signed in; the line says only what is wrong.
      expect(row.detail).toBe(signedIn ? '2.0.0 · Up to date' : '2.0.0 · Not signed in')
      expect(row.state).toBe(signedIn ? 'done' : 'available')
      if (signedIn) {
        expect(row.secondary?.label).toBe('Switch account')
        row.secondary!.run()
        expect(signIns).toEqual([{ agent, force: true }])
      } else {
        expect(row.actionLabel).toBe('Sign in')
        expect(row.secondary).toBeUndefined()
      }
    }
  }
})

test('a provider update uses the selected host action and leaves busy rows disabled', () => {
  let updated = false
  const status = { agent: 'claude' as const, installedVersion: '1.0.0', check: { kind: 'available' as const, latestVersion: '2.0.0', checkedAt: 0 } }
  const rows = providerUpdateRows([{ id: 'claude', label: 'Claude Code', state: 'done', detail: 'Installed' }], [status], actions({ update: () => { updated = true } }))
  // The Update button names the new release; the line does not repeat it.
  expect(rows[0]?.detail).toBe('1.0.0')
  expect(rows[0]?.update?.label).toBe('Update to 2.0.0')
  rows[0]?.update?.run()
  expect(updated).toBe(true)
  const busy = providerUpdateRows([{ id: 'claude', label: 'Claude Code', state: 'busy', detail: 'Installing…' }], [status], actions())
  expect(busy[0]?.detail).toBe('Updating…')
  expect(busy[0]?.update).toBeUndefined()
})

function installed(agent: SetupAgent, installation: Partial<ProviderInstallation>): ProviderUpdateStatus {
  return {
    agent,
    installedVersion: '1.0.0',
    check: { kind: 'up-to-date', checkedAt: 0 },
    installation: { method: 'native', managed: true, path: `/bin/${agent}`, canUpdate: true, remediation: null, source: 'vendor', automatic: false, ...installation },
  }
}

test('every installed agent shows where it comes from in its menu, with a switch only when there is somewhere to go', () => {
  // WHY: the installations were a second card that repeated each agent, and its
  // switch was the only way to update an agent that Solus did not install.
  const row = (agent: SetupAgent) => ({ id: agent, label: agent, state: 'done' as const, detail: 'Installed and signed in' })
  const selected: Array<[SetupAgent, string]> = []
  const rows = providerUpdateRows([row('claude'), row('codex'), row('agy')], [
    installed('claude', { method: 'homebrew', managed: false, canUpdate: false }),
    installed('codex', { existingPath: '/opt/homebrew/bin/codex' }),
    installed('agy', { existingPath: null }),
  ], actions({ selectInstallation: (agent, to) => { selected.push([agent, to]) } }))
  expect(rows.map(({ installation }) => [installation?.summary, installation?.change?.label ?? null, installation?.change?.description ?? null])).toEqual([
    ['Installed with Homebrew', 'Use a copy managed by Solus', 'Keeps /bin/claude'],
    ['Managed by Solus', 'Go back to the PATH installation', 'Uses /opt/homebrew/bin/codex'],
    ['Managed by Solus', null, null],
  ])
  rows[0]!.installation!.change!.run()
  rows[1]!.installation!.change!.run()
  expect(selected).toEqual([['claude', 'native'], ['codex', 'existing']])

  // A cloud host names its installation but offers no switch.
  const cloud = providerUpdateRows([row('claude')], [installed('claude', { method: 'homebrew', managed: false, canUpdate: false })], actions({ maySelectInstallation: false }))
  expect(cloud[0]?.installation?.change).toBeNull()
})

test('the provider summary names every agent that is up to date', () => {
  const status = { providers: [installed('claude', {}), installed('codex', {}), installed('agy', {})] } as HostUpdateStatus
  expect(providerSummary(status)).toBe('Claude Code, Codex, and Google Antigravity are up to date')
})
