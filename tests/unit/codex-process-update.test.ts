import { expect, test } from 'bun:test'
import { CodexAppServerClient } from '@solus/server/execution/agents/codex/codex-agent'
import { CodexProcessUpdate } from '@solus/server/execution/agents/codex/codex-process-update'

class TestClient extends CodexAppServerClient {
  barrier: Promise<void> | null = null
  readonly versions: Array<string | null> = []
  isBusy = false
  failVersion: string | null = null

  override get hasStarted(): boolean { return true }
  override pauseRequestsForUpdate(barrier: Promise<void> | null): void { this.barrier = barrier }
  override async restartForUpdate(version: string | null): Promise<void> {
    expect(this.barrier).not.toBeNull()
    this.versions.push(version)
    if (version && version === this.failVersion) throw new Error('Startup failed')
  }
}

test('a staged update waits for all work before it replaces Codex and releases new requests', async () => {
  const client = new TestClient()
  const pinned = new TestClient({ binaryPath: '/pinned/codex' })
  client.isBusy = true
  pinned.isBusy = true
  const update = new CodexProcessUpdate(() => [client, pinned], (current) => current === client ? client.isBusy : pinned.isBusy)
  const selecting = Promise.withResolvers<void>()
  const finishSelection = Promise.withResolvers<void>()
  const phases: string[] = []
  const activating = update.activate({
    version: '0.172.0',
    select: async () => { selecting.resolve(); await finishSelection.promise },
    restore: async () => { throw new Error('Unexpected rollback') },
    progress: (phase) => { phases.push(phase) },
  })
  expect(phases).toEqual(['waiting'])
  expect(client.barrier).toBeNull()
  expect(client.versions).toEqual([])
  client.isBusy = false
  await selecting.promise
  const addedDuringSwitch = new TestClient()
  update.hold(addedDuringSwitch)
  expect(client.barrier).not.toBeNull()
  expect(addedDuringSwitch.barrier).toBe(client.barrier)
  expect(pinned.barrier).toBeNull()
  finishSelection.resolve()
  await activating
  expect(phases).toEqual(['waiting', 'switching'])
  expect(client.versions).toEqual(['0.172.0'])
  expect(client.barrier).toBeNull()
  expect(addedDuringSwitch.barrier).toBeNull()
  expect(pinned.versions).toEqual([])
})

test('a failed startup restores the previous selection before unblocking new requests', async () => {
  const client = new TestClient()
  client.failVersion = '0.172.0'
  const update = new CodexProcessUpdate(() => [client], () => false)
  await expect(update.activate({
    version: '0.172.0',
    select: async () => {},
    restore: async () => {
      expect(client.barrier).not.toBeNull()
      expect(client.versions).toEqual(['0.172.0'])
    },
    progress: () => {},
  })).rejects.toThrow('Startup failed')
  expect(client.versions).toEqual(['0.172.0', null])
  expect(client.barrier).toBeNull()
})

test.each([false, true])('an in-place update stops the running binary before replacement (npm fails: %s)', async (fails) => {
  const steps: string[] = []
  const client = new class extends TestClient {
    override async stopForUpdate() {
      expect(this.barrier).not.toBeNull()
      steps.push('stop')
    }
  }()
  const update = new CodexProcessUpdate(() => [client], () => false)
  const operation = update.activate({
    inPlace: true,
    version: '0.172.0',
    select: async () => {
      steps.push('replace')
      if (fails) throw new Error('npm failed')
    },
    progress: () => {},
  })
  if (fails) await expect(operation).rejects.toThrow('npm failed')
  else await operation
  expect(steps).toEqual(['stop', 'replace'])
  expect(client.versions).toEqual([fails ? null : '0.172.0'])
  expect(client.barrier).toBeNull()
})
