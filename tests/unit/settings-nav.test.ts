import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS_NAV_GROUPS, settingsNavGroups, settingsNavTabId, settingsTabShown, type SettingsNavGroup } from '@solus/workspace-ui/components/settings/lib/settings-nav'
import type { SettingsTab } from '@solus/workspace-ui/contexts/workspace/routing/route-registry'

// The settings sidebar follows T3 Code's groups. Organization and Policy live
// inside the unified Solus Cloud page, so there is no separate Organization group.

const SETTINGS_PAGE = readFileSync(join(import.meta.dir, '../../packages/workspace-ui/src/components/settings/SettingsPage.svelte'), 'utf8')
const tabs = [...SETTINGS_PAGE.matchAll(/\{\s*id: "([^"]+)",[^}]*?group: "([^"]+)"/g)].map((match) => ({
  // SAFETY: the page's own `TabMeta` type checks both values; this reads them back from the source.
  id: match[1] as SettingsTab,
  group: match[2] as SettingsNavGroup,
}))

describe('the settings sidebar', () => {
  test('lists the groups in T3 Code order without a separate Organization group', () => {
    expect(tabs.length).toBeGreaterThan(18)
    for (const tab of tabs) expect(SETTINGS_NAV_GROUPS).toContain(tab.group)
    expect(settingsNavGroups(tabs, true).map((section) => section.group)).toEqual(['Preferences', 'Agents', 'Code', 'Connections', 'More'])
    expect(settingsNavGroups(tabs, true).filter((section) => section.headingHidden).map((section) => section.group)).toEqual(['Preferences', 'More'])
  })

  test('keeps every page reachable from a group, Account & sync included', () => {
    for (const isSignedIn of [true, false]) {
      const shown = tabs.filter((tab) => settingsTabShown(tab.id, isSignedIn))
      const inGroups = settingsNavGroups(shown, isSignedIn).flatMap((section) => section.items.map((tab) => tab.id))
      expect(new Set(inGroups)).toEqual(new Set(shown.map((tab) => tab.id)))
      expect(inGroups).toContain('account')
    }
  })

  test('unifies Solus Cloud, Organization, and Policy under the Solus Cloud entry', () => {
    const shown = (isSignedIn: boolean) => tabs.filter((tab) => settingsTabShown(tab.id, isSignedIn)).map((tab) => tab.id)
    for (const isSignedIn of [true, false]) {
      expect(shown(isSignedIn)).toContain('cloud')
      expect(shown(isSignedIn)).not.toContain('organization')
      expect(shown(isSignedIn)).not.toContain('policy')
    }
    expect(settingsNavTabId('cloud')).toBe('cloud')
    expect(settingsNavTabId('organization')).toBe('cloud')
    expect(settingsNavTabId('policy')).toBe('cloud')
    expect(settingsNavTabId('general')).toBe('general')
  })

  test('places Usage under Agents directly below Providers', () => {
    const agents = settingsNavGroups(tabs, true).find((section) => section.group === 'Agents')
    expect(agents).toBeDefined()
    const ids = agents!.items.map((tab) => tab.id)
    expect(ids.indexOf('usage')).toBe(ids.indexOf('providers') + 1)
  })
})
