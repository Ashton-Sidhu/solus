import { expect, test } from 'bun:test'
import type { ServerUpdateOperation } from '@solus/contracts/server-update'
import { serverUpdateProgress, serverUpdateStepLine } from '@solus/client-core/server-update-steps'

const operation = (phase: ServerUpdateOperation['phase'], progress?: number): ServerUpdateOperation =>
  ({ operationId: '00000000-0000-4000-8000-000000000001', version: '0.43.0', phase, progress })

const states = (phase: ServerUpdateOperation['phase']) => serverUpdateProgress(operation(phase), true)?.steps.map((step) => step.state)

test('the steps follow the order the host supervisor runs them in', () => {
  expect(states('downloading')).toEqual(['current', 'pending', 'pending'])
  expect(states('waiting')).toEqual(['done', 'current', 'pending'])
  expect(states('restarting')).toEqual(['done', 'done', 'current'])
})

test('the download fills its own part of the whole update by its percent', () => {
  const downloading = serverUpdateProgress(operation('downloading', 0.78), true)!
  expect(downloading.current).toBe('Downloading 78%')
  expect(downloading.downloadPercent).toBe(78)
  expect(downloading.fraction).toBeCloseTo(0.26)
  // A host whose supervisor does not report progress still shows its step.
  expect(serverUpdateProgress(operation('downloading'), true)).toMatchObject({ current: 'Downloading', downloadPercent: null, fraction: 0 })
  // The archive is checked and unpacked after the last byte.
  expect(serverUpdateProgress(operation('downloading', 1), true)!.current).toBe('Verifying')
  // The progress of an earlier step does not leak into a later one.
  expect(serverUpdateProgress(operation('waiting', 1), true)).toMatchObject({ downloadPercent: null, fraction: 1 / 3 })
})

test('a restart that took the host away reads as a reconnect, not as stuck', () => {
  const away = serverUpdateProgress(operation('restarting'), false)!
  expect(away.current).toBe('Reconnecting')
  expect(away.fraction).toBeCloseTo(2.5 / 3)
  expect(serverUpdateStepLine(away)).toBe('Step 3 of 3 · Reconnecting')
})

test('an update that ended has no steps: its result is shown instead', () => {
  for (const phase of ['succeeded', 'failed', 'cancelled'] as const) expect(serverUpdateProgress(operation(phase), true)).toBeNull()
  expect(serverUpdateProgress(null, true)).toBeNull()
})
test('the expected running version confirms the restart while the update result is pending', () => {
  const restarting = operation('restarting')
  expect(serverUpdateProgress(restarting, true, '0.0.0')?.current).toBe('Restarting')
  expect(serverUpdateProgress(restarting, false, restarting.version)?.current).toBe('Reconnecting')
  const confirming = serverUpdateProgress(restarting, true, restarting.version)
  expect(confirming?.current).toBe(`Confirming ${restarting.version}`)
  expect(confirming?.fraction).toBe(serverUpdateProgress(restarting, false)?.fraction)
  expect(serverUpdateProgress(operation('failed'), true, restarting.version)).toBeNull()
})
