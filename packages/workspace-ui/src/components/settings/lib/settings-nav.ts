import type { SettingsTab } from '../../../contexts/workspace/routing/route-registry'

export const SETTINGS_NAV_GROUPS = ['Preferences', 'Agents', 'Code', 'Connections', 'More'] as const
export type SettingsNavGroup = (typeof SETTINGS_NAV_GROUPS)[number]

const HIDDEN_HEADINGS: ReadonlySet<SettingsNavGroup> = new Set(['Preferences', 'More'])

export interface SettingsNavPage<Tab extends { id: SettingsTab; group: SettingsNavGroup }> {
  group: SettingsNavGroup
  headingHidden: boolean
  items: Tab[]
}

export function settingsNavTabId(tabId: SettingsTab): SettingsTab {
  return tabId === 'cloud' || tabId === 'organization' || tabId === 'services' || tabId === 'policy' ? 'account' : tabId
}

export function settingsTabShown(tabId: SettingsTab, _isSignedIn: boolean): boolean {
  return tabId !== 'cloud' && tabId !== 'organization' && tabId !== 'services' && tabId !== 'policy'
}

export function settingsTabGroup(tab: { id: SettingsTab; group: SettingsNavGroup }, _isSignedIn: boolean): SettingsNavGroup {
  return tab.group
}

export function settingsNavGroups<Tab extends { id: SettingsTab; group: SettingsNavGroup }>(
  tabs: readonly Tab[],
  isSignedIn: boolean,
): SettingsNavPage<Tab>[] {
  return SETTINGS_NAV_GROUPS.map((group) => ({
    group,
    headingHidden: HIDDEN_HEADINGS.has(group),
    items: tabs.filter((tab) => settingsTabGroup(tab, isSignedIn) === group),
  })).filter((section) => section.items.length > 0)
}
