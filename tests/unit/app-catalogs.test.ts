import { expect, test } from 'bun:test'
import { normalizeHostCapabilities, supportsSettingsSurface } from '@solus/client-core/host-capabilities'

test('code intelligence capability controls the tools settings surface', () => {
  expect(supportsSettingsSurface(normalizeHostCapabilities({ codeIntel: true }), 'tools')).toBe(true)
  expect(supportsSettingsSurface(normalizeHostCapabilities({}), 'tools')).toBe(false)
})

test('the client keeps the file manager a host advertises', () => {
  // WHY: the schema strips keys it does not name. Without this field the host
  // said "finder" and the project row's "Open in Finder" never appeared.
  expect(normalizeHostCapabilities({ fileManager: 'finder' }).fileManager).toBe('finder')
  expect(normalizeHostCapabilities({ fileManager: 'a-future-file-manager' }).fileManager).toBeUndefined()
})
